import { appStore, preview } from '../platform/native'
import { loadAppDevelopmentGuide } from '../platform/appDevelopment'
import { uploadImage } from './imageClient'
import type { AgentConfig, AppInfo, TokenUsage, WorkStep } from '../shared/types'
import type { AssistantMessage, ContentPart, ModelMessage } from './context'
import { COMPACTION_STATUS, decodeContextJsonl, encodeContextJsonl, messageText, repairModelContext, stampMessage } from './context'
import { latestReminder, STOP_MESSAGE } from './modelClient'
import type { RequestControl, UsageState } from './modelClient'
import type { ToolList } from './providers/types'
import { DEFAULT_COMPACTION_PERCENT, modelInfo } from '../shared/providers'
import type { NetworkRetryHooks } from './network'
import { appSystemPrompt, generalSubagentPrompt, generalSystemPrompt, subagentPrompt } from './prompts'
import { currentPersona, personaInstruction } from './personas'
import { generalSubagentTools, generalTools, projectTools, subagentTools, unboundTools } from './tools'
import { compactIfNeeded, requestWithRecovery } from './recovery'
import { buildContextBreakdown } from './contextBreakdown'
import { capText } from './toolOutput'
import { addCost, modelCost } from '../shared/pricing'
import { endStep, startStep } from './steps'
import { NETWORK_RETRY_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX, agentRoundStatus } from './contracts'
import type { AgentHooks } from './contracts'
import { GENERAL_PLAN_KEY, NEW_APP_PLAN_KEY, readTodo, todoPrompt } from './plan'
import { OutputRateAccumulator } from '../shared/outputRate'
import { developmentModelFromConfig } from '../shared/development'
import { RoundLiveRate } from './liveRate'
import { assertDelegateAllowed, isSubagentRole } from './toolPolicy'
import type { AgentRole } from './toolPolicy'
import { runToolBatch } from './toolBatch'
import { SubagentTracker } from './subagents'
import { prepareToolCall } from './agentToolkit'
import type { ToolRuntime } from './agentToolkit'
import type { BuildState, FileTarget, TurnAccounting } from './runtimeTypes'

export class AgentRuntime {
  private messages: ModelMessage[] = [stampMessage({ role: 'system', content: appSystemPrompt })]
  private currentAppId: string | undefined
  private currentAppName = ''
  private developmentGuide = ''
  private lastBuild: BuildState | undefined
  private running = false
  private lastSeq = 0
  /** Reports that arrived while a run was mid-round, flushed only at safe message boundaries. */
  private readonly externalQueue: { models: ModelMessage[]; seq: number }[] = []
  /** Serializes derived context writes so an older snapshot can never overwrite a newer one. */
  private saveChain: Promise<void> = Promise.resolve()
  private abortRequested = false
  /** Aborts the run's requests and retry waits the moment `abort()` is called; renewed for each run. */
  private abortController = new AbortController()
  /** The step shown as running; a network retry shows its own status and then this one returns. */
  private currentStatus = ''
  /** Last reported top-level prompt size; seeds threshold checks on the next user run. */
  private lastContextTokens = 0
  /** Immutable role: parent sessions own delegation/work; each child owns its own runtime and context. */
  private readonly role: AgentRole
  /** Child runtimes spawned by this parent; each child has independent state and abort control. */
  private readonly subagents = new SubagentTracker<AgentRuntime>()
  /** Unique status owner so parallel parent/subagent runtimes cannot overwrite each other. */
  private readonly activityOwner = crypto.randomUUID()
  private retrySequence = 0

  /** A compaction archived messages of the main context; a subagent compacts its own, which has no transcript. */
  private readonly compacted = (archivedMessages: number): void => {
    if (!isSubagentRole(this.role)) this.hooks.onCompacted?.(archivedMessages)
  }

  /** omp-style user abort: stop the active run and every live child at the next round/stream boundary. */
  abort(): void {
    this.abortRequested = true
    this.abortController.abort(new Error(STOP_MESSAGE))
    this.subagents.abortAll()
  }

  /** The status of the running step, kept so that a network retry can put it back afterwards. */
  private readonly setStatus = (text: string): void => {
    this.currentStatus = text
    this.hooks.onActivity({ owner: this.activityOwner, subagent: isSubagentRole(this.role), kind: 'status', text })
  }

  /** Live usage snapshot: estimated rate while streams produce tokens, else real-only. */
  private emitLiveUsage(turn: TurnAccounting): void {
    const live = turn.outputRate.liveView(performance.now())
    this.hooks.onUsage?.({ ...turn.usage, ...(live.estimated && live.rate !== undefined ? { liveOutputRate: live.rate } : {}) })
  }

  /** A retry token keeps sibling endings from clearing it; the step returns once connected or given up. */
  private networkRetry(statusPrefix: string): NetworkRetryHooks {
    const owner = this.activityOwner
    const subagent = isSubagentRole(this.role)
    const retryId = `${owner}:${++this.retrySequence}`
    return {
      signal: this.abortController.signal,
      onRetry: (attempt, total) => this.hooks.onActivity({
        owner, subagent, kind: 'retry', retryId,
        text: `${statusPrefix}${NETWORK_RETRY_STATUS_PREFIX}${attempt}/${total}`,
      }),
      onRetryEnd: () => {
        this.hooks.onActivity({ owner, subagent, kind: 'retryEnd', retryId })
        this.setStatus(this.currentStatus)
      },
    }
  }

  constructor(private readonly hooks: AgentHooks, app?: AppInfo, private readonly mode: 'app' | 'general' = 'app', private readonly sessionId?: string, role?: AgentRole) {
    this.role = role ?? (mode === 'general' ? 'general' : 'app')
    if (app) {
      this.currentAppId = app.id
      this.currentAppName = app.name
    }
    if (this.role === 'app-subagent' && app) {
      this.messages[0] = stampMessage({ role: 'system', content: `${subagentPrompt}\nCurrent App: "${app.name}" (id: ${app.id}).` })
    } else if (this.role === 'general-subagent') {
      this.messages[0] = stampMessage({ role: 'system', content: generalSubagentPrompt })
    } else if (mode === 'general') {
      this.messages[0] = stampMessage({ role: 'system', content: generalSystemPrompt })
    } else if (app) {
      this.messages[0] = stampMessage({ role: 'system', content: this.appPrompt() })
    }
  }

  private appPrompt(): string {
    const binding = this.currentAppId
      ? `\nThis conversation is bound to App "${this.currentAppName}" (id: ${this.currentAppId}). Work only on this App.`
      : ''
    return `${appSystemPrompt}${this.developmentGuide}${binding}`
  }

  /** Full-fidelity JSONL of the live model context (tool calls and reasoning included). */
  serializeContext(): string {
    return encodeContextJsonl(this.messages)
  }

  /** Fast snapshot restore plus events written after that snapshot; no UI-history approximation.
   *  A context saved by an older build is repaired first, so it can be sent to the provider again. */
  restoreContext(jsonl: string, lastSeq: number, tail: string[]): void {
    const restored = jsonl ? decodeContextJsonl(jsonl) : [this.messages[0]]
    restored[0] = this.messages[0]
    this.messages = repairModelContext([...restored, ...tail.flatMap((model) => JSON.parse(model) as ModelMessage[])])
    this.lastSeq = lastSeq
  }

  /** The host already appended both UI and model payloads; an active run receives them at its
   *  next round boundary instead of in the middle of a tool-call batch. */
  async acceptExternalMessage(models: ModelMessage[], seq: number): Promise<void> {
    const stamped = models.map((message) => message.at ? message : stampMessage(message))
    if (this.running) {
      this.externalQueue.push({ models: stamped, seq })
      return
    }
    this.messages.push(...stamped)
    this.lastSeq = Math.max(this.lastSeq, seq)
    await this.saveContext()
  }

  /** Appends queued external messages after all tool results of the current round are in place. */
  private flushExternalMessages(): void {
    if (!this.externalQueue.length) return
    for (const item of this.externalQueue.splice(0)) {
      this.messages.push(...item.models)
      this.lastSeq = Math.max(this.lastSeq, item.seq)
    }
  }

  private async saveContext(): Promise<void> {
    const jsonl = this.serializeContext()
    const lastSeq = this.lastSeq
    const write = this.saveChain.then(() => this.hooks.onContext?.(jsonl, lastSeq))
    this.saveChain = write.then(() => undefined, () => undefined)
    await write
  }

  /** True when a recovered brief is already the trailing user message of the saved context. */
  private endsWithPrompt(prompt: string): boolean {
    const last = this.messages.at(-1)
    return last?.role === 'user' && messageText(last) === prompt
  }

  async run(prompt: string, image?: string, options?: { reuseTrailingPrompt?: boolean }): Promise<void> {
    if (this.running) throw new Error('Kaiwu Craft is already working')
    this.running = true
    let failed = false
    let failure: unknown
    // Billed usage of this reply, summed over every model round and subagent request it took.
    const turnUsage: TokenUsage = { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 }
    const turn: TurnAccounting = { usage: turnUsage, outputRate: new OutputRateAccumulator() }
    try {
      // Keep the visible request durable even when configuration or upload fails.
      this.lastSeq = Math.max(this.lastSeq, await this.hooks.onEvent({ id: crypto.randomUUID(), ui: { role: 'user', text: prompt, image } }))
      // General chat and scheduled assistant work use the chat route; App work uses development.
      const config = await appStore.getAgentConfig(this.mode === 'general' ? 'chat' : 'development')
      if (!config.apiKey) throw new Error('Add a model API key in Kaiwu Craft settings first')
      if (this.mode !== 'general') this.hooks.onRunModel?.(developmentModelFromConfig(config), 'development')
      if (this.mode !== 'general' && !this.developmentGuide) {
        this.developmentGuide = `\n\n${await loadAppDevelopmentGuide()}`
        this.messages[0] = stampMessage({ role: 'system', content: this.appPrompt() })
      }
      // The persona may have changed through the memory tool since the last run.
      if (this.mode === 'general') {
        this.messages[0] = stampMessage({ role: 'system', content: generalSystemPrompt + personaInstruction(await currentPersona()) })
      }
      const imagePart = image ? await uploadImage(config, image) : undefined
      const content: string | ContentPart[] = imagePart
        ? [{ type: 'text', text: prompt }, imagePart]
        : prompt
      const userAt = new Date().toISOString()
      const userModels: ModelMessage[] = [
        stampMessage({ role: 'latest_reminder', content: latestReminder() }, userAt),
        stampMessage({ role: 'user', content }, userAt),
      ]
      const reusePrompt = options?.reuseTrailingPrompt === true && this.endsWithPrompt(prompt)
      if (!reusePrompt) {
        this.messages.push(...userModels)
        this.lastSeq = Math.max(this.lastSeq, await this.hooks.onEvent({ id: crypto.randomUUID(), models: userModels }))
      }
      // App work has no event log: persist before the first model request so process death during a
      // long round cannot lose the brief. The assistant's events are durable on their own; it saves
      // its derived snapshot once per finished run instead of rewriting it on every round.
      if (this.mode !== 'general') await this.saveContext()
      const assistant = await this.runLoop(config, this.messages, () => this.tools(), '', async (newModels) => {
        if (newModels.length) {
          this.lastSeq = Math.max(this.lastSeq, await this.hooks.onEvent({ id: crypto.randomUUID(), models: newModels }))
        }
        if (this.mode !== 'general') await this.saveContext()
      }, turn)
      this.lastSeq = Math.max(this.lastSeq, await this.hooks.onEvent({
        id: crypto.randomUUID(), models: [assistant],
        ui: {
          role: 'assistant', text: assistant.content ?? 'Done',
          usage: turnUsage.input || turnUsage.output || turnUsage.requests ? turnUsage : undefined,
        },
      }))
    } catch (error) {
      failed = true
      failure = error
    } finally {
      // A parent stop or failure must never leave a subagent running in the background.
      this.subagents.abortAll()
      await this.subagents.drain()
      this.running = false
      this.flushExternalMessages()
      if (this.mode === 'app' && this.currentAppId) {
        await preview.closeBackground(this.currentAppId).catch(() => {})
      }
      try {
        await this.saveContext()
      } catch (error) {
        // A failed save must not mask the run's own error or leave the runtime stuck aborted.
        if (!failed) {
          failed = true
          failure = error
        } else {
          console.error('Could not save Kaiwu Craft model context', error)
        }
      }
      if (turnUsage.input || turnUsage.output || turnUsage.requests || turnUsage.webRequests) {
        this.hooks.onUsage?.({ ...turnUsage })
      }
      // Cleared once a run is over rather than when one begins, so a stop pressed before the
      // first round still ends that run. A stop aborts this run's controller; the next run
      // starts with a fresh one.
      this.abortRequested = false
      this.abortController = new AbortController()
      this.hooks.onActivity({ owner: this.activityOwner, subagent: isSubagentRole(this.role), kind: 'end' })
    }
    if (failed) throw failure
  }

  /**
   * Shared main/subagent loop, omp-aligned: no fixed round cap. A turn ends when the model
   * stops calling tools, the user aborts, or a request fails permanently; context pressure
   * is handled by the per-round compaction, not by a budget.
   */
  private async runLoop(config: AgentConfig, messages: ModelMessage[], toolsForRound: () => ToolList, statusPrefix = '', afterRound?: (newModels: ModelMessage[]) => Promise<void>, turn?: TurnAccounting): Promise<AssistantMessage> {
    const subagent = isSubagentRole(this.role)
    const usage: UsageState = { promptTokens: subagent ? 0 : this.lastContextTokens, completionTokens: 0, cacheHitTokens: 0, reported: false }
    const contextWindow = config.contextWindow && config.contextWindow > 0 ? config.contextWindow : modelInfo(config.provider, config.model).contextWindow
    const percent = config.compactionPercent && config.compactionPercent > 0 && config.compactionPercent <= 100
      ? config.compactionPercent
      : DEFAULT_COMPACTION_PERCENT
    const triggerTokens = Math.floor(contextWindow * percent / 100)
    const pendingScreenshots: ContentPart[] = []
    let round = 0
    // Only the assistant chat streams visible text; App work follows status and usage instead.
    const control: RequestControl = {
      signal: this.abortController.signal,
      aborted: () => this.abortRequested,
      onDelta: subagent || this.mode !== 'general' ? undefined : (text) => this.hooks.onDelta?.(text),
      onReasoning: (text) => this.hooks.onReasoning?.(text, subagent),
      sessionId: this.sessionId,
    }
    // The Development App follows the run through its latest action and output.
    const record = (step: WorkStep) => this.hooks.onStep?.(step)
    for (;;) {
      if (this.abortRequested) throw new Error(STOP_MESSAGE)
      await compactIfNeeded(messages, usage, triggerTokens, false, this.role === 'general', this.setStatus, this.compacted)
      // Reports wait until the previous round's tool results are complete, then join the context.
      this.flushExternalMessages()
      const plan = todoPrompt(await readTodo(this.planKey()))
      round += 1
      const thinkingStatus = `${statusPrefix}${agentRoundStatus(round, 'reasoning')}`
      this.setStatus(thinkingStatus)
      const thinking = startStep(record, { kind: 'round', round, subagent })
      const roundTools = toolsForRound()
      let assistant: AssistantMessage
      const roundStartedAt = Date.now()
      const liveRate = turn && this.mode !== 'general'
        ? new RoundLiveRate(turn, (snapshot) => this.hooks.onUsage?.(snapshot))
        : undefined
      const roundControl: RequestControl = {
        ...control,
        onFirstOutput: () => this.setStatus(`${statusPrefix}${agentRoundStatus(round, 'generating')}`),
        onAttemptStart: () => {
          if (this.currentStatus === COMPACTION_STATUS) this.setStatus(thinkingStatus)
          if (!liveRate) return
          liveRate.reset()
          this.emitLiveUsage(turn!)
        },
        onOutput: liveRate ? (estimatedTokens) => liveRate.add(estimatedTokens) : undefined,
      }
      try {
        assistant = await requestWithRecovery(config, messages, roundTools, usage, triggerTokens, roundControl, this.networkRetry(statusPrefix), this.role === 'general', this.setStatus, plan, this.compacted)
      } catch (error) {
        if (liveRate) {
          liveRate.end()
          this.emitLiveUsage(turn!)
        }
        throw error
      } finally {
        liveRate?.end()
        endStep(record, thinking)
      }
      // A round without a reported usage chunk must not leave its estimate visible.
      if (liveRate && !usage.reported) this.emitLiveUsage(turn!)
      assistant = stampMessage(assistant)
      if (usage.reported && turn) {
        const turnUsage = turn.usage
        if (!subagent) this.lastContextTokens = usage.promptTokens
        const roundCost = modelCost(config.provider, config.model, {
          promptTokens: usage.promptTokens,
          cacheHitTokens: usage.cacheHitTokens,
          completionTokens: usage.completionTokens,
        }, roundStartedAt)
        assistant.usage = {
          input: usage.promptTokens,
          output: usage.completionTokens,
          cache: usage.cacheHitTokens,
          cacheRate: usage.promptTokens > 0 ? usage.cacheHitTokens / usage.promptTokens * 100 : 0,
          ...(roundCost ? { cost: roundCost.amount, currency: roundCost.currency } : { costUnavailable: true }),
        }
        turnUsage.input += usage.promptTokens
        turnUsage.output += usage.completionTokens
        turnUsage.cache += usage.cacheHitTokens
        turnUsage.requests = (turnUsage.requests ?? 0) + 1
        addCost(turnUsage, roundCost)
        const outputRate = turn.outputRate.add(usage.completionTokens, usage.generationMs)
        if (outputRate !== undefined) turnUsage.outputRate = outputRate
        if (!subagent) {
          // The final round's prompt is the context the next reply starts from.
          turnUsage.context = usage.promptTokens
          const breakdown = buildContextBreakdown(messages, roundTools, plan, usage.promptTokens)
          if (breakdown) turnUsage.breakdown = breakdown
        }
        this.emitLiveUsage(turn)
      }
      const newModels: ModelMessage[] = [assistant]
      messages.push(assistant)
      if (!assistant.tool_calls?.length) return assistant
      // A remark is over as soon as it is written: it starts and ends in one go.
      if (assistant.content?.trim()) endStep(record, startStep(record, { kind: 'note', note: assistant.content, subagent }))
      const runtime = this.toolRuntime()
      const calls = assistant.tool_calls.map((call) => prepareToolCall(call, {
        runtime, config, roundTools, statusPrefix, subagent, record, turn, pendingScreenshots,
      }))
      const toolResults = await runToolBatch(calls, {
        role: this.role,
        roundTools,
        concurrency: config.subagentConcurrency,
        aborted: () => this.abortRequested,
        stopMessage: STOP_MESSAGE,
      })
      for (const result of toolResults) {
        // The screenshot itself goes to the model as an image; the tool message and the progress
        // page share the note that it follows.
        const toolMessage: ModelMessage = stampMessage({
          role: 'tool', tool_call_id: result.id,
          content: JSON.stringify(result.output),
        })
        messages.push(toolMessage)
        newModels.push(toolMessage)
      }
      if (pendingScreenshots.length) {
        const message: ModelMessage = stampMessage({
          role: 'user',
          content: [
            {
              type: 'text',
              text: pendingScreenshots.length === 1
                ? 'Latest real Kaiwu Craft preview screenshot. Use it to verify layout, then continue testing.'
                : 'Latest real Kaiwu Craft preview screenshots. Use them to verify layout, then continue testing.',
            },
            ...pendingScreenshots,
          ],
        })
        messages.push(message)
        newModels.push(message)
        pendingScreenshots.length = 0
      }
      await afterRound?.(newModels)
    }
  }

  private async runSubagent(task: string, app: AppInfo | undefined, turn: TurnAccounting | undefined): Promise<unknown> {
    assertDelegateAllowed(this.role)
    if (!turn) throw new Error('Delegation requires an active parent turn')
    if (this.abortRequested) throw new Error(STOP_MESSAGE)
    // Each subagent reads the latest subagent route/key; it never inherits its parent's config.
    const config = await appStore.getAgentConfig('subagent')
    if (!config.apiKey) throw new Error('Add a model API key in Kaiwu Craft settings first')
    if (this.abortRequested) throw new Error(STOP_MESSAGE)
    if (this.mode !== 'general') this.hooks.onRunModel?.(developmentModelFromConfig(config), 'subagent')
    const child = new AgentRuntime(this.hooks, app, app ? 'app' : 'general', this.sessionId, app ? 'app-subagent' : 'general-subagent')
    const tools = app ? subagentTools : generalSubagentTools
    return await this.subagents.track(child, child.runSubagentTask(config, task, tools, turn))
  }

  private async runSubagentTask(config: AgentConfig, task: string, tools: ToolList, turn: TurnAccounting): Promise<unknown> {
    if (this.abortRequested) throw new Error(STOP_MESSAGE)
    const at = new Date().toISOString()
    const system = messageText(this.messages[0])
    const messages: ModelMessage[] = [
      stampMessage({ role: 'system', content: system }, at),
      stampMessage({ role: 'user', content: task }, at),
    ]
    const report = await this.runLoop(config, messages, () => tools, SUBAGENT_STATUS_PREFIX, undefined, turn)
      .then((assistant) => ({ ok: true, report: capText(assistant.content ?? 'Done', 2000) }))
      .finally(() => this.hooks.onActivity({ owner: this.activityOwner, subagent: true, kind: 'end' }))
    return report
  }

  private toolRuntime(): ToolRuntime {
    return {
      role: this.role,
      mode: this.mode,
      hooks: this.hooks,
      networkRetry: (prefix) => this.networkRetry(prefix),
      appId: () => this.appId(),
      fileTarget: () => this.fileTarget(),
      projectApp: () => this.projectApp(),
      planKey: () => this.planKey(),
      setStatus: (text) => this.setStatus(text),
      selectApp: (app) => this.selectApp(app),
      runSubagent: (task, app, turn) => this.runSubagent(task, app, turn),
      getLastBuild: () => this.lastBuild,
      setLastBuild: (build) => { this.lastBuild = build },
    }
  }

  /** A newly created App switches from app create to the bound development tools immediately. */
  private tools(): ToolList {
    if (this.mode === 'general') return generalTools
    return this.currentAppId ? projectTools : unboundTools
  }


  /** Assistant files are private; a work session/subagent can only touch its bound App. */
  private fileTarget(): FileTarget {
    if (this.mode === 'general') return { name: 'general workspace' }
    return { appId: this.appId(), name: this.currentAppName }
  }

  /** Build/delegate/publish act only on the current work session or its App subagent. */
  private async projectApp(): Promise<AppInfo> {
    if (this.mode === 'general') throw new Error('Development belongs in an App work session')
    this.appId()
    const app = (await appStore.listApps()).find((candidate) => candidate.id === this.currentAppId)
    if (!app) throw new Error(`App ${this.currentAppName} no longer exists`)
    return app
  }

  private planKey(): string {
    if (this.mode === 'general') return GENERAL_PLAN_KEY
    return this.currentAppId ?? NEW_APP_PLAN_KEY
  }

  private appId(): string {
    if (!this.currentAppId) throw new Error('Create an App first')
    return this.currentAppId
  }

  private async selectApp(app: AppInfo): Promise<void> {
    this.currentAppId = app.id
    this.currentAppName = app.name
    this.messages[0] = stampMessage({ role: 'system', content: this.appPrompt() })
    await this.hooks.onAppSelected(app)
  }

}
