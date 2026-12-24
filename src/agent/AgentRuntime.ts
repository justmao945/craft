import { compileProject } from '../compiler/compiler'
import { appStore, preview } from '../platform/native'
import { loadAppDevelopmentGuide } from '../platform/appDevelopment'
import { executeAppTool } from './appTools'
import { buildStatus } from './apps'
import { uploadImage } from './imageClient'
import type { AgentConfig, AppInfo, BuildArtifact, TokenUsage, WorkStep } from '../shared/types'
import type { AssistantMessage, ContentPart, ModelMessage } from './context'
import { decodeContextJsonl, encodeContextJsonl, messageText, repairModelContext, stampMessage } from './context'
import { runFileTool, runMemoryTool, runPreviewTool } from './toolRunners'
import { latestReminder, STOP_MESSAGE } from './modelClient'
import type { RequestControl, UsageState } from './modelClient'
import type { ToolList } from './providers/types'
import { DEFAULT_COMPACTION_PERCENT, modelInfo } from '../shared/providers'
import { readUrl, webSearch } from './webTools'
import type { NetworkRetryHooks } from './network'
import { executeScheduleTool } from './scheduleTools'
import { executeDeviceTool } from './deviceTools'
import { appSystemPrompt, generalSystemPrompt, subagentPrompt } from './prompts'
import { currentPersona, personaInstruction } from './personas'
import { noProject, resolveApp } from './apps'
import { generalTools, optionalNumber, projectTools, stringArgument, subagentTools, ToolArgumentsSchema, unboundTools } from './tools'
import { compactIfNeeded, requestWithRecovery } from './recovery'
import { buildContextBreakdown } from './contextBreakdown'
import { capText, clampWebCount } from './toolOutput'
import { addCost, modelCost, webRequestCost } from '../shared/pricing'
import { endStep, startStep } from './steps'
import { workspaceHash } from './workspaceHash'
import type { ToolArguments } from './tools'
import { AGENT_ROUND_STATUS_PREFIX, NETWORK_RETRY_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX } from './contracts'
import type { AgentHooks } from './contracts'
import { GENERAL_PLAN_KEY, NEW_APP_PLAN_KEY, readTodo, todoItems, todoPrompt } from './plan'
import { OutputRateAccumulator } from '../shared/outputRate'
/** Where a file tool reads and writes: an App's sources, or the assistant's general workspace. */
interface FileTarget {
  /** The App whose sources are meant; absent for the general workspace. */
  appId?: string
  name: string
}

export class AgentRuntime {
  private messages: ModelMessage[] = [stampMessage({ role: 'system', content: appSystemPrompt })]
  private currentAppId: string | undefined
  private currentAppName = ''
  private developmentGuide = ''
  private lastBuild: { appId: string; artifact: BuildArtifact; sourcesHash: string } | undefined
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
  /** While a subagent runs, its streamed text is a report, not a chat reply. */
  private subagentRunning = false
  /** The App the running subagent works on; every App-scoped call it makes is its own. */
  private subagentApp: AppInfo | undefined
  /** Last reported top-level prompt size; seeds threshold checks on the next user run. */
  private lastContextTokens = 0
  /** Usage object shared by the running main turn and its subagents for live/cost accounting. */
  private activeTurnUsage: TokenUsage | undefined
  /** Cumulative generation time of the running task; rounds without measurable timing are skipped. */
  private activeOutputRate: OutputRateAccumulator | undefined

  /** A compaction archived messages of the main context; a subagent compacts its own, which has no transcript. */
  private readonly compacted = (archivedMessages: number): void => {
    if (!this.subagentRunning) this.hooks.onCompacted?.(archivedMessages)
  }

  /** omp-style user abort: stop the active run (nested subagents included) at the next round boundary. */
  abort(): void {
    this.abortRequested = true
    this.abortController.abort(new Error(STOP_MESSAGE))
  }

  /** The status of the running step, kept so that a network retry can put it back afterwards. */
  private readonly setStatus = (text: string): void => {
    this.currentStatus = text
    this.hooks.onStatus(text)
  }

  /** A dropped connection shows as its own status under the run's prefix; the step's returns once
   * the request got through or was given up. */
  private networkRetry(statusPrefix: string): NetworkRetryHooks {
    return {
      signal: this.abortController.signal,
      onRetry: (attempt, total) => this.hooks.onStatus(`${statusPrefix}${NETWORK_RETRY_STATUS_PREFIX}${attempt}/${total}`),
      onRetryEnd: () => this.setStatus(this.currentStatus),
    }
  }

  constructor(private readonly hooks: AgentHooks, app?: AppInfo, private readonly mode: 'app' | 'general' = 'app', private readonly sessionId?: string) {
    if (mode === 'general') this.messages[0] = stampMessage({ role: 'system', content: generalSystemPrompt })
    if (app) {
      this.currentAppId = app.id
      this.currentAppName = app.name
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
    this.activeTurnUsage = turnUsage
    this.activeOutputRate = new OutputRateAccumulator()
    try {
      // Keep the visible request durable even when configuration or upload fails.
      this.lastSeq = Math.max(this.lastSeq, await this.hooks.onEvent({ id: crypto.randomUUID(), ui: { role: 'user', text: prompt, image } }))
      // General chat and scheduled assistant work use the chat route; App work uses development.
      const config = await appStore.getAgentConfig(this.mode === 'general' ? 'chat' : 'development')
      if (!config.apiKey) throw new Error('Add a model API key in Kaiwu Craft settings first')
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
      }, turnUsage)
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
      this.activeTurnUsage = undefined
      this.activeOutputRate = undefined
      // Cleared once a run is over rather than when one begins, so a stop pressed before the
      // first round still ends that run. A stop aborts this run's controller; the next run
      // starts with a fresh one.
      this.abortRequested = false
      this.abortController = new AbortController()
    }
    if (failed) throw failure
  }

  /**
   * Shared main/subagent loop, omp-aligned: no fixed round cap. A turn ends when the model
   * stops calling tools, the user aborts, or a request fails permanently; context pressure
   * is handled by the per-round compaction, not by a budget.
   */
  private async runLoop(config: AgentConfig, messages: ModelMessage[], toolsForRound: () => ToolList, statusPrefix = '', afterRound?: (newModels: ModelMessage[]) => Promise<void>, turnUsage?: TokenUsage): Promise<AssistantMessage> {
    const subagent = this.subagentRunning
    const usage: UsageState = { promptTokens: subagent ? 0 : this.lastContextTokens, completionTokens: 0, cacheHitTokens: 0, reported: false }
    const contextWindow = config.contextWindow && config.contextWindow > 0 ? config.contextWindow : modelInfo(config.provider, config.model).contextWindow
    const percent = config.compactionPercent && config.compactionPercent > 0 && config.compactionPercent <= 100
      ? config.compactionPercent
      : DEFAULT_COMPACTION_PERCENT
    const triggerTokens = Math.floor(contextWindow * percent / 100)
    const pendingScreenshots: ContentPart[] = []
    let round = 0
    // A subagent's partial report is not chat content; only the main conversation streams deltas.
    const control: RequestControl = {
      signal: this.abortController.signal,
      aborted: () => this.abortRequested,
      onDelta: this.subagentRunning ? undefined : (text) => this.hooks.onDelta?.(text),
      onReasoning: (text) => this.hooks.onReasoning?.(text, this.subagentRunning),
      sessionId: this.sessionId,
    }
    // The Development App follows the run through its latest action and output.
    const record = (step: WorkStep) => this.hooks.onStep?.(step)
    for (;;) {
      if (this.abortRequested) throw new Error(STOP_MESSAGE)
      await compactIfNeeded(messages, usage, triggerTokens, false, this.mode === 'general', this.setStatus, this.compacted)
      // Reports wait until the previous round's tool results are complete, then join the context.
      this.flushExternalMessages()
      const plan = todoPrompt(await readTodo(this.planKey()))
      this.setStatus(`${statusPrefix}${AGENT_ROUND_STATUS_PREFIX}${round + 1}: reasoning`)
      round += 1
      const thinking = startStep(record, { kind: 'round', round, subagent })
      const roundTools = toolsForRound()
      let assistant: AssistantMessage
      const roundStartedAt = Date.now()
      try {
        assistant = await requestWithRecovery(config, messages, roundTools, usage, triggerTokens, control, this.networkRetry(statusPrefix), this.mode === 'general', this.setStatus, plan, this.compacted)
      } finally {
        endStep(record, thinking)
      }
      assistant = stampMessage(assistant)
      if (usage.reported && turnUsage) {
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
        const outputRate = this.activeOutputRate?.add(usage.completionTokens, usage.generationMs)
        if (outputRate !== undefined) turnUsage.outputRate = outputRate
        if (!subagent) {
          // The final round's prompt is the context the next reply starts from.
          turnUsage.context = usage.promptTokens
          const breakdown = buildContextBreakdown(messages, roundTools, plan, usage.promptTokens)
          if (breakdown) turnUsage.breakdown = breakdown
        }
        this.hooks.onUsage?.({ ...turnUsage })
      }
      const newModels: ModelMessage[] = [assistant]
      messages.push(assistant)
      if (!assistant.tool_calls?.length) return assistant
      // A remark is over as soon as it is written: it starts and ends in one go.
      if (assistant.content?.trim()) endStep(record, startStep(record, { kind: 'note', note: assistant.content, subagent }))
      for (const call of assistant.tool_calls) {
        this.setStatus(`${statusPrefix}${call.function.name}`)
        const tool = startStep(record, { kind: 'tool', name: call.function.name, subagent })
        let output: unknown
        // A call whose arguments failed to parse leaves the Development App without details.
        let args: ToolArguments | undefined
        try {
          const toolArgs = ToolArgumentsSchema.parse(JSON.parse(call.function.arguments || '{}'))
          args = toolArgs
          output = await this.executeTool(call.function.name, toolArgs, config)
          if (call.function.name === 'web' && (toolArgs.action === 'search' || toolArgs.action === 'read')) {
            if (turnUsage) {
              const fee = webRequestCost(config.provider, config.model)
              turnUsage.webRequests = (turnUsage.webRequests ?? 0) + 1
              if (fee !== undefined) addCost(turnUsage, fee)
              this.hooks.onUsage?.({ ...turnUsage })
            }
          }
          if (call.function.name === 'preview') {
            let image = typeof output === 'string' && toolArgs.action === 'screenshot' ? output : undefined
            if (!image && output && typeof output === 'object' && !Array.isArray(output)
              && 'screenshot' in output && typeof output.screenshot === 'string') {
              image = output.screenshot
            }
            if (image) {
              const extras = output && typeof output === 'object' && !Array.isArray(output)
                ? Object.fromEntries(Object.entries(output).filter(([key]) => key !== 'screenshot'))
                : {}
              pendingScreenshots.push(await uploadImage(config, image))
              output = { ...extras, ok: true, note: 'Screenshot follows' }
            }
          }
        } catch (error) {
          output = { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
        // The screenshot itself goes to the model as an image; the tool message and the progress
        // page share the note that it follows.
        const reported = output
        endStep(record, tool, args, reported)
        const toolMessage: ModelMessage = stampMessage({
          role: 'tool', tool_call_id: call.id,
          content: JSON.stringify(reported),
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

  private async runSubagent(task: string, app: AppInfo): Promise<unknown> {
    // Each subagent reads the latest subagent route/key; it never inherits its parent's config.
    const config = await appStore.getAgentConfig('subagent')
    if (!config.apiKey) throw new Error('Add a model API key in Kaiwu Craft settings first')
    const at = new Date().toISOString()
    const messages: ModelMessage[] = [
      stampMessage({ role: 'system', content: `${subagentPrompt}\nCurrent App: "${app.name}" (id: ${app.id}).` }, at),
      stampMessage({ role: 'user', content: task }, at),
    ]
    this.subagentRunning = true
    this.subagentApp = app
    try {
      const assistant = await this.runLoop(config, messages, () => subagentTools, SUBAGENT_STATUS_PREFIX, undefined, this.activeTurnUsage)
      return { ok: true, report: capText(assistant.content ?? 'Done', 2000) }
    } finally {
      this.subagentRunning = false
      this.subagentApp = undefined
    }
  }

  private async executeTool(name: string, args: ToolArguments, config: AgentConfig): Promise<unknown> {
    switch (name) {
      case 'app':
        return executeAppTool(args, this.hooks, this.mode === 'app' ? (app) => this.selectApp(app) : undefined)
      case 'work': {
        if (!this.hooks.onWork) throw new Error('Work sessions are only available to the assistant')
        const action = stringArgument(args, 'action')
        if (action !== 'start' && action !== 'send' && action !== 'status' && action !== 'stop') throw new Error('Unknown work action')
        if ((action === 'start' || action === 'send') && !args.brief) throw new Error('brief is required')
        const named = args.app === undefined ? undefined : await resolveApp(stringArgument(args, 'app'))
        return this.hooks.onWork(action, args.brief === undefined ? undefined : stringArgument(args, 'brief'), named)
      }
      case 'web': {
        const retry = this.networkRetry(this.subagentRunning ? SUBAGENT_STATUS_PREFIX : '')
        switch (stringArgument(args, 'action')) {
          case 'search':
            return webSearch(config, stringArgument(args, 'query'), clampWebCount(optionalNumber(args, 'count')), args.need_content === true, retry)
          case 'read':
            return readUrl(config, stringArgument(args, 'url'), retry)
          default:
            throw new Error('Unknown web action')
        }
      }
      case 'file': {
        const target = this.fileTarget()
        return runFileTool(args, target, () => {
          if (target.appId && this.lastBuild?.appId === target.appId) this.lastBuild = undefined
        })
      }
      case 'build': {
        const app = await this.projectApp()
        if (!app.hasWorkspace) throw new Error(noProject(app))
        return this.buildApp(app)
      }
      case 'preview':
        return runPreviewTool(args, this.subagentApp?.id ?? this.appId())
      case 'todo': {
        const action = stringArgument(args, 'action')
        if (action !== 'read' && action !== 'write') throw new Error('Unknown todo action')
        const named = this.mode === 'general' && args.app !== undefined ? await resolveApp(stringArgument(args, 'app')) : undefined
        if (action === 'write' && this.mode === 'general' && args.app !== undefined) {
          throw new Error('The assistant only reads App plans; use work send to change one')
        }
        const key = named?.id ?? this.planKey()
        if (action === 'read') return { items: await readTodo(key) }
        const items = todoItems(args.items)
        await this.hooks.onTodo(items)
        return { ok: true, items }
      }
      case 'memory':
        if (this.mode !== 'general') throw new Error('Long-term memory belongs only to the assistant')
        return runMemoryTool(args)
      case 'schedule':
        if (this.mode !== 'general') throw new Error('Tasks belong only to the assistant')
        return executeScheduleTool(args)
      case 'device':
        if (this.mode !== 'general') throw new Error('The phone belongs only to the assistant')
        return executeDeviceTool(args)
      case 'delegate':
        return this.runSubagent(stringArgument(args, 'task'), await this.projectApp())
      case 'publish': {
        const app = await this.projectApp()
        const build = this.lastBuild
        if (!build || build.appId !== app.id) throw new Error(`Build ${app.name} before publishing it`)
        const unchanged = async () => {
          const workspace = await appStore.getWorkspace(app.id)
          if (await workspaceHash(workspace.files) !== build.sourcesHash) {
            this.lastBuild = undefined
            throw new Error(`${app.name}'s sources changed since its last build; run build before publishing it`)
          }
        }
        await unchanged()
        if (!await this.hooks.confirm(`Publish ${app.name}?`, 'publish')) return { ok: false, error: 'User did not approve publishing' }
        // The confirmation may have waited while another conversation touched the project.
        await unchanged()
        const snapshot = await appStore.createSnapshot(app.id, stringArgument(args, 'message'))
        await appStore.saveBuild(app.id, snapshot.id, build.artifact.js, build.artifact.css, false, build.artifact.icon)
        const published = await appStore.publish(app.id, snapshot.id)
        await this.hooks.onAppsChanged()
        return {
          ok: true,
          app: { id: published.id, name: published.name, status: buildStatus(published), project: published.hasWorkspace },
          snapshot: { id: snapshot.id, message: capText(snapshot.message, 200), createdAt: snapshot.createdAt },
        }
      }
      default:
        throw new Error(`Unknown tool: ${name}`)
    }
  }

  /** A newly created App switches from app create to the bound development tools immediately. */
  private tools(): ToolList {
    if (this.mode === 'general') return generalTools
    return this.currentAppId ? projectTools : unboundTools
  }


  /** Assistant files are private; a work session/subagent can only touch its bound App. */
  private fileTarget(): FileTarget {
    if (this.subagentApp) return { appId: this.subagentApp.id, name: this.subagentApp.name }
    if (this.mode === 'general') return { name: 'general workspace' }
    return { appId: this.appId(), name: this.currentAppName }
  }

  /** Build/delegate/publish act only on the current work session or its subagent. */
  private async projectApp(): Promise<AppInfo> {
    if (this.subagentApp) return this.subagentApp
    if (this.mode === 'general') throw new Error('Development belongs in an App work session')
    this.appId()
    const app = (await appStore.listApps()).find((candidate) => candidate.id === this.currentAppId)
    if (!app) throw new Error(`App ${this.currentAppName} no longer exists`)
    return app
  }

  private planKey(): string {
    if (this.mode === 'general') return GENERAL_PLAN_KEY
    return this.subagentApp?.id ?? this.currentAppId ?? NEW_APP_PLAN_KEY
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

  private async buildApp(app: AppInfo): Promise<unknown> {
    this.lastBuild = undefined
    const workspace = await appStore.getWorkspace(app.id)
    this.setStatus(`Compiling ${workspace.app.name}`)
    const sourcesHash = await workspaceHash(workspace.files)
    const result = await compileProject(workspace.files)
    if (result.diagnostics.length || !result.js) return { ok: false, diagnostics: result.diagnostics }
    const buildId = await appStore.saveBuild(app.id, undefined, result.js, result.css, true, result.icon)
    this.lastBuild = { appId: app.id, artifact: { buildId, js: result.js, css: result.css, icon: result.icon }, sourcesHash }
    // The first draft build turns the App into "unpublished changes" in the lists.
    await this.hooks.onAppsChanged()
    await preview.openDraft(app.id, workspace.app.name, true)
    return { ok: true, buildId, diagnostics: [] }
  }
}
