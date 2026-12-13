import { compileProject } from '../compiler/compiler'
import { generalStore, appStore, preview } from '../platform/native'
import { craftSource } from '../platform/craftSource'
import { executeStoreTool } from './storeTools'
import { executeAppTool } from './appTools'
import { listMemory, readMemory, readMemoryKey, removeMemory, searchMemory, writeMemory, writeMemoryKey } from './memory'
import { uploadImage } from './imageClient'
import type { AgentConfig, AppInfo, BuildArtifact, TokenUsage, WorkStep } from '../shared/types'
import type { AssistantMessage, ContentPart, ModelMessage } from './context'
import {
  applyFileEdit, decodeContextJsonl, encodeContextJsonl, repairModelContext, sliceFileLines,
} from './context'
import { latestReminder, STOP_MESSAGE } from './modelClient'
import type { RequestControl, ToolList, UsageState } from './modelClient'
import { readUrl, webSearch } from './webTools'
import type { NetworkRetryHooks } from './network'
import { executeScheduleTool } from './scheduleTools'
import { executeDeviceTool } from './deviceTools'
import { appSystemPrompt, generalSystemPrompt, subagentPrompt } from './prompts'
import { currentPersona, personaInstruction } from './personas'
import { noProject, resolveApp } from './apps'
import { generalTools, optionalNumber, optionalString, projectTools, stringArgument, subagentTools, ToolArgumentsSchema, unboundTools } from './tools'
import { compactIfNeeded, requestWithRecovery } from './recovery'
import { endStep, startStep } from './steps'
import type { ToolArguments } from './tools'
import type { AgentHooks } from './contracts'
import { GENERAL_PLAN_KEY, NEW_APP_PLAN_KEY, readTodo, todoItems, todoPrompt } from './plan'

/** Status-literal contract with App.tsx: 'Agent round N: reasoning', the subagent prefix and the
 * network retry, e.g. 'Network retry 1/5'. */
export const AGENT_ROUND_STATUS_PREFIX = 'Agent round '
export const SUBAGENT_STATUS_PREFIX = 'Subagent: '
export const NETWORK_RETRY_STATUS_PREFIX = 'Network retry '

/** Usage-based compaction trigger (omp-style): fire at TRIGGER percent of the model window. */
const DEFAULT_CONTEXT_WINDOW_TOKENS = 1_000_000
const DEFAULT_COMPACTION_PERCENT = 30
/** Where a file tool reads and writes: an App's sources, or the assistant's general workspace. */
interface FileTarget {
  /** The App whose sources are meant; absent for the general workspace. */
  appId?: string
  name: string
}

export class AgentRuntime {
  private messages: ModelMessage[] = [{ role: 'system', content: appSystemPrompt }]
  private currentAppId: string | undefined
  private currentAppName = ''
  private lastBuild: { appId: string; artifact: BuildArtifact } | undefined
  private running = false
  private lastSeq = 0
  private abortRequested = false
  /** Aborts the run's requests and retry waits the moment `abort()` is called; renewed for each run. */
  private abortController = new AbortController()
  /** The step shown as running; a network retry shows its own status and then this one returns. */
  private currentStatus = ''
  /** While a subagent runs, its streamed text is a report, not a chat reply. */
  private subagentRunning = false
  /** The App the running subagent works on; every App-scoped call it makes is its own. */
  private subagentApp: AppInfo | undefined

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

  constructor(private readonly hooks: AgentHooks, app?: AppInfo, private readonly mode: 'app' | 'general' = 'app') {
    if (mode === 'general') this.messages[0] = { role: 'system', content: generalSystemPrompt }
    if (app) {
      this.currentAppId = app.id
      this.currentAppName = app.name
      this.messages[0] = {
        role: 'system',
        content: `${appSystemPrompt}\nThis conversation is bound to App "${app.name}" (id: ${app.id}). Work only on this App.`,
      }
    }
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

  /** The host already appended both UI and model payloads; advance the derived snapshot. */
  async acceptExternalMessage(models: ModelMessage[], seq: number): Promise<void> {
    this.messages.push(...models)
    this.lastSeq = seq
    await this.saveContext()
  }

  private async saveContext(): Promise<void> {
    await this.hooks.onContext?.(this.serializeContext(), this.lastSeq)
  }

  async run(prompt: string, image?: string): Promise<void> {
    if (this.running) throw new Error('Craft is already working')
    this.running = true
    try {
      // Keep the visible request durable even when configuration or upload fails.
      this.lastSeq = await this.hooks.onEvent({ id: crypto.randomUUID(), ui: { role: 'user', text: prompt, image } })
      const config = await appStore.getAgentConfig()
      if (!config.apiKey) throw new Error('Add a model API key in Craft settings first')
      // The persona may have changed through the memory tool since the last run.
      if (this.mode === 'general') {
        this.messages[0] = { role: 'system', content: generalSystemPrompt + personaInstruction(await currentPersona()) }
      }
      const imagePart = image ? await uploadImage(config, image) : undefined
      const content: string | ContentPart[] = imagePart
        ? [{ type: 'text', text: prompt }, imagePart]
        : prompt
      const userModels: ModelMessage[] = [{ role: 'latest_reminder', content: latestReminder() }, { role: 'user', content }]
      this.messages.push(...userModels)
      this.lastSeq = await this.hooks.onEvent({ id: crypto.randomUUID(), models: userModels })
      // Billed usage of this reply, summed over every model round it took (tool calls included).
      const turnUsage: TokenUsage = { input: 0, output: 0, cache: 0 }
      const assistant = await this.runLoop(config, this.messages, () => this.tools(), '', async (newModels) => {
        if (newModels.length) {
          this.lastSeq = await this.hooks.onEvent({ id: crypto.randomUUID(), models: newModels })
        }
        await this.saveContext()
      }, turnUsage)
      this.lastSeq = await this.hooks.onEvent({
        id: crypto.randomUUID(), models: [assistant],
        ui: {
          role: 'assistant', text: assistant.content ?? 'Done',
          usage: turnUsage.input || turnUsage.output ? turnUsage : undefined,
        },
      })
    } finally {
      this.running = false
      if (this.mode === 'app') await preview.closeBackground().catch(() => {})
      await this.saveContext()
      // Cleared once a run is over rather than when one begins, so a stop pressed before the
      // first round still ends that run. A stop aborts this run's controller; the next run
      // starts with a fresh one.
      this.abortRequested = false
      this.abortController = new AbortController()
    }
  }

  /**
   * Shared main/subagent loop, omp-aligned: no fixed round cap. A turn ends when the model
   * stops calling tools, the user aborts, or a request fails permanently; context pressure
   * is handled by the per-round compaction, not by a budget.
   */
  private async runLoop(config: AgentConfig, messages: ModelMessage[], toolsForRound: () => ToolList, statusPrefix = '', afterRound?: (newModels: ModelMessage[]) => Promise<void>, turnUsage?: TokenUsage): Promise<AssistantMessage> {
    const usage: UsageState = { promptTokens: 0, completionTokens: 0, cacheHitTokens: 0, reported: false }
    const contextWindow = config.contextWindow && config.contextWindow > 0 ? config.contextWindow : DEFAULT_CONTEXT_WINDOW_TOKENS
    const percent = config.compactionPercent && config.compactionPercent > 0 && config.compactionPercent <= 100
      ? config.compactionPercent
      : DEFAULT_COMPACTION_PERCENT
    const triggerTokens = Math.floor(contextWindow * percent / 100)
    let pendingScreenshot: ContentPart | undefined
    let round = 0
    // A subagent's partial report is not chat content; only the main conversation streams deltas.
    const control: RequestControl = {
      signal: this.abortController.signal,
      aborted: () => this.abortRequested,
      onDelta: this.subagentRunning ? undefined : (text) => this.hooks.onDelta?.(text),
      onReasoning: (text) => this.hooks.onReasoning?.(text, this.subagentRunning),
    }
    // The progress page follows the run through its rounds, remarks and tool calls.
    const record = (step: WorkStep) => this.hooks.onStep?.(step)
    const subagent = this.subagentRunning
    for (;;) {
      if (this.abortRequested) throw new Error(STOP_MESSAGE)
      await compactIfNeeded(messages, usage, triggerTokens, false, this.mode === 'general', this.setStatus, this.compacted)
      const plan = todoPrompt(await readTodo(this.planKey()))
      this.setStatus(`${statusPrefix}${AGENT_ROUND_STATUS_PREFIX}${round + 1}: reasoning`)
      round += 1
      const thinking = startStep(record, { kind: 'round', round, subagent })
      let assistant: AssistantMessage
      try {
        assistant = await requestWithRecovery(config, messages, toolsForRound(), usage, triggerTokens, control, this.networkRetry(statusPrefix), this.mode === 'general', this.setStatus, plan, this.compacted)
      } finally {
        endStep(record, thinking)
      }
      if (usage.reported && turnUsage) {
        turnUsage.input += usage.promptTokens
        turnUsage.output += usage.completionTokens
        turnUsage.cache += usage.cacheHitTokens
        // The final round's prompt is the context the next reply starts from.
        turnUsage.context = usage.promptTokens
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
        let screenshotResult = false
        // A call whose arguments failed to parse leaves the progress page without them.
        let args: ToolArguments | undefined
        try {
          const toolArgs = ToolArgumentsSchema.parse(JSON.parse(call.function.arguments || '{}'))
          args = toolArgs
          output = await this.executeTool(call.function.name, toolArgs, config)
          if (call.function.name === 'preview' && toolArgs.action === 'screenshot' && typeof output === 'string') {
            pendingScreenshot = await uploadImage(config, output)
            screenshotResult = true
          }
        } catch (error) {
          output = { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
        // The screenshot itself goes to the model as an image; the tool message and the progress
        // page share the note that it follows.
        const reported = screenshotResult ? { ok: true, note: 'Screenshot follows' } : output
        endStep(record, tool, args, reported)
        const toolMessage: ModelMessage = {
          role: 'tool', tool_call_id: call.id,
          content: JSON.stringify(reported),
        }
        messages.push(toolMessage)
        newModels.push(toolMessage)
      }
      if (pendingScreenshot) {
        const message: ModelMessage = {
          role: 'user',
          content: [
            { type: 'text', text: 'Latest real Craft preview screenshot. Use it to verify layout, then continue testing.' },
            pendingScreenshot,
          ],
        }
        messages.push(message)
        newModels.push(message)
        pendingScreenshot = undefined
      }
      await afterRound?.(newModels)
    }
  }

  private async runSubagent(task: string, config: AgentConfig, app: AppInfo): Promise<unknown> {
    const messages: ModelMessage[] = [
      { role: 'system', content: `${subagentPrompt}\nCurrent App: "${app.name}" (id: ${app.id}).` },
      { role: 'user', content: task },
    ]
    this.subagentRunning = true
    this.subagentApp = app
    try {
      const assistant = await this.runLoop(config, messages, () => subagentTools, SUBAGENT_STATUS_PREFIX)
      return { ok: true, report: assistant.content ?? 'Done' }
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
      case 'store':
        return executeStoreTool(args, this.hooks)
      case 'craft': {
        switch (stringArgument(args, 'action')) {
          case 'list':
            return { files: await craftSource.list(optionalString(args, 'path'), optionalNumber(args, 'limit')) }
          case 'read': {
            const path = stringArgument(args, 'path')
            return { path, ...sliceFileLines(await craftSource.readFile(path), optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
          }
          default:
            throw new Error('Unknown craft action')
        }
      }
      case 'web': {
        const retry = this.networkRetry(this.subagentRunning ? SUBAGENT_STATUS_PREFIX : '')
        switch (stringArgument(args, 'action')) {
          case 'search':
            return webSearch(config, stringArgument(args, 'query'), Math.min(10, optionalNumber(args, 'count') ?? 5), args.need_content === true, retry)
          case 'read':
            return readUrl(config, stringArgument(args, 'url'), retry)
          default:
            throw new Error('Unknown web action')
        }
      }
      case 'file': {
        const target = this.fileTarget()
        switch (stringArgument(args, 'action')) {
          case 'list':
            return { files: target.appId ? await appStore.listFiles(target.appId) : await generalStore.listFiles() }
          case 'read': {
            const path = stringArgument(args, 'path')
            const content = target.appId ? await appStore.readFile(target.appId, path) : await generalStore.readFile(path)
            return { path, workspace: target.name, ...sliceFileLines(content, optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
          }
          case 'write': {
            const path = stringArgument(args, 'path')
            const content = stringArgument(args, 'content', true)
            if (target.appId) await appStore.writeFile(target.appId, path, content)
            else await generalStore.writeFile(path, content)
            return { ok: true, path, workspace: target.name }
          }
          case 'edit': {
            const path = stringArgument(args, 'path')
            const current = target.appId ? await appStore.readFile(target.appId, path) : await generalStore.readFile(path)
            const edit = applyFileEdit(current, stringArgument(args, 'old_string'), stringArgument(args, 'new_string', true), args.replace_all === true)
            if (target.appId) await appStore.writeFile(target.appId, path, edit.content)
            else await generalStore.writeFile(path, edit.content)
            return { ok: true, path, workspace: target.name, replacements: edit.replacements }
          }
          default:
            throw new Error('Unknown file action')
        }
      }
      case 'build': {
        const app = await this.projectApp()
        if (!app.hasWorkspace) throw new Error(noProject(app))
        return this.buildApp(app)
      }
      case 'preview':
        switch (stringArgument(args, 'action')) {
          case 'inspect':
            return preview.inspect()
          case 'screenshot':
            return preview.screenshot()
          case 'click':
            await preview.click({ testId: optionalString(args, 'testId'), text: optionalString(args, 'text') })
            return { ok: true }
          case 'input':
            await preview.input({ testId: optionalString(args, 'testId'), label: optionalString(args, 'label'), value: stringArgument(args, 'value', true) })
            return { ok: true }
          case 'logs':
            return { logs: await preview.logs() }
          default:
            throw new Error('Unknown preview action')
        }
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
        switch (stringArgument(args, 'action')) {
          case 'search':
            return { results: await searchMemory(stringArgument(args, 'query')) }
          case 'read':
            return args.key === undefined
              ? readMemory(Math.floor(optionalNumber(args, 'seq') ?? 0), optionalNumber(args, 'limit') ?? 12)
              : readMemoryKey(stringArgument(args, 'key'))
          case 'write':
            return args.key === undefined
              ? writeMemory(stringArgument(args, 'text'), optionalString(args, 'id'))
              : writeMemoryKey(stringArgument(args, 'key'), args.value)
          case 'list':
            return listMemory()
          case 'remove':
            return removeMemory(stringArgument(args, 'id'))
          default:
            throw new Error('Unknown memory action')
        }
      case 'schedule':
        if (this.mode !== 'general') throw new Error('Scheduled tasks belong only to the assistant')
        return executeScheduleTool(args)
      case 'device':
        if (this.mode !== 'general') throw new Error('The phone belongs only to the assistant')
        return executeDeviceTool(args)
      case 'delegate':
        return this.runSubagent(stringArgument(args, 'task'), config, await this.projectApp())
      case 'publish': {
        const app = await this.projectApp()
        if (!this.lastBuild || this.lastBuild.appId !== app.id) throw new Error(`Build ${app.name} before publishing it`)
        if (!await this.hooks.confirm(`Publish ${app.name}?`, 'publish')) return { ok: false, error: 'User did not approve publishing' }
        const snapshot = await appStore.createSnapshot(app.id, stringArgument(args, 'message'))
        await appStore.saveBuild(app.id, snapshot.id, this.lastBuild.artifact.js, this.lastBuild.artifact.css, false)
        const published = await appStore.publish(app.id, snapshot.id)
        await this.hooks.onAppsChanged()
        return { ok: true, app: published, snapshot }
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
    this.messages[0] = {
      role: 'system',
      content: `${appSystemPrompt}\nThis conversation is bound to App "${app.name}" (id: ${app.id}). Work only on this App.`,
    }
    await this.hooks.onAppSelected(app)
  }

  private async buildApp(app: AppInfo): Promise<unknown> {
    const workspace = await appStore.getWorkspace(app.id)
    this.setStatus(`Compiling ${workspace.app.name}`)
    const result = await compileProject(workspace.files)
    if (result.diagnostics.length || !result.js) return { ok: false, diagnostics: result.diagnostics }
    const buildId = await appStore.saveBuild(app.id, undefined, result.js, result.css, true)
    this.lastBuild = { appId: app.id, artifact: { buildId, js: result.js, css: result.css } }
    // The first draft build turns the App into "unpublished changes" in the lists.
    await this.hooks.onAppsChanged()
    await preview.openDraft(app.id, workspace.app.name, true)
    return { ok: true, buildId, diagnostics: [] }
  }
}
