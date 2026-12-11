import { compileProject } from '../compiler/compiler'
import { generalStore, giftStore, preview } from '../native'
import { sourceRepo } from '../repository'
import { executeSquareTool } from './squareTools'
import { executeGiftTool } from './giftTools'
import { listMemory, readMemory, readMemoryKey, removeMemory, searchMemory, writeMemory, writeMemoryKey } from './memory'
import { uploadImage } from './imageClient'
import type { AgentConfig, Gift, BuildArtifact, TokenUsage, WorkStep } from '../types'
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
import { giftSystemPrompt, generalSystemPrompt, subagentPrompt } from './prompts'
import { currentPersona, personaInstruction } from '../personas'
import { noProject, resolveGift } from './gifts'
import { generalTools, optionalNumber, optionalString, projectTools, stringArgument, subagentTools, ToolArgumentsSchema, unboundTools } from './tools'
import { compactIfNeeded, requestWithRecovery } from './recovery'
import { endStep, startStep } from './steps'
import type { ToolArguments } from './tools'
import type { AgentHooks } from './contracts'
import { GENERAL_PLAN_KEY, NEW_GIFT_PLAN_KEY, readTodo, todoItems, todoPrompt } from './plan'

/** Status-literal contract with App.tsx: 'Agent round N: reasoning', the subagent prefix and the
 * network retry, e.g. 'Network retry 1/5'. */
export const AGENT_ROUND_STATUS_PREFIX = 'Agent round '
export const SUBAGENT_STATUS_PREFIX = 'Subagent: '
export const NETWORK_RETRY_STATUS_PREFIX = 'Network retry '

/** Usage-based compaction trigger (omp-style): fire at TRIGGER percent of the model window. */
const DEFAULT_CONTEXT_WINDOW_TOKENS = 1_000_000
const DEFAULT_COMPACTION_PERCENT = 30
/** Where a file tool reads and writes: a Gift's sources, or the assistant's general workspace. */
interface FileTarget {
  /** The Gift whose sources are meant; absent for the general workspace. */
  giftId?: string
  name: string
}

export class AgentRuntime {
  private messages: ModelMessage[] = [{ role: 'system', content: giftSystemPrompt }]
  private currentGiftId: string | undefined
  private currentGiftName = ''
  private lastBuild: { giftId: string; artifact: BuildArtifact } | undefined
  private running = false
  private lastSeq = 0
  private abortRequested = false
  /** Aborts the run's requests and retry waits the moment `abort()` is called; renewed for each run. */
  private abortController = new AbortController()
  /** The step shown as running; a network retry shows its own status and then this one returns. */
  private currentStatus = ''
  /** While a subagent runs, its streamed text is a report, not a chat reply. */
  private subagentRunning = false
  /** The Gift the running subagent works on; every Gift-scoped call it makes is its own. */
  private subagentGift: Gift | undefined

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

  constructor(private readonly hooks: AgentHooks, gift?: Gift, private readonly mode: 'gift' | 'general' = 'gift') {
    if (mode === 'general') this.messages[0] = { role: 'system', content: generalSystemPrompt }
    if (gift) {
      this.currentGiftId = gift.id
      this.currentGiftName = gift.name
      this.messages[0] = {
        role: 'system',
        content: `${giftSystemPrompt}\nThis conversation is bound to Gift "${gift.name}" (id: ${gift.id}). Work only on this Gift.`,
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
      const config = await giftStore.getAgentConfig()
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
      if (this.mode === 'gift') await preview.closeBackground().catch(() => {})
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

  private async runSubagent(task: string, config: AgentConfig, gift: Gift): Promise<unknown> {
    const messages: ModelMessage[] = [
      { role: 'system', content: `${subagentPrompt}\nCurrent Gift: "${gift.name}" (id: ${gift.id}).` },
      { role: 'user', content: task },
    ]
    this.subagentRunning = true
    this.subagentGift = gift
    try {
      const assistant = await this.runLoop(config, messages, () => subagentTools, SUBAGENT_STATUS_PREFIX)
      return { ok: true, report: assistant.content ?? 'Done' }
    } finally {
      this.subagentRunning = false
      this.subagentGift = undefined
    }
  }

  private async executeTool(name: string, args: ToolArguments, config: AgentConfig): Promise<unknown> {
    switch (name) {
      case 'gift':
        return executeGiftTool(args, this.hooks, this.mode === 'gift' ? (gift) => this.selectGift(gift) : undefined)
      case 'work': {
        if (!this.hooks.onWork) throw new Error('Work sessions are only available to the assistant')
        const action = stringArgument(args, 'action')
        if (action !== 'start' && action !== 'send' && action !== 'status' && action !== 'stop') throw new Error('Unknown work action')
        if ((action === 'start' || action === 'send') && !args.brief) throw new Error('brief is required')
        const named = args.gift === undefined ? undefined : await resolveGift(stringArgument(args, 'gift'))
        return this.hooks.onWork(action, args.brief === undefined ? undefined : stringArgument(args, 'brief'), named)
      }
      case 'square':
        return executeSquareTool(args, this.hooks)
      case 'craft': {
        switch (stringArgument(args, 'action')) {
          case 'list':
            return { files: await sourceRepo.list(optionalString(args, 'path'), optionalNumber(args, 'limit')) }
          case 'read': {
            const path = stringArgument(args, 'path')
            return { path, ...sliceFileLines(await sourceRepo.readFile(path), optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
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
            return { files: target.giftId ? await giftStore.listFiles(target.giftId) : await generalStore.listFiles() }
          case 'read': {
            const path = stringArgument(args, 'path')
            const content = target.giftId ? await giftStore.readFile(target.giftId, path) : await generalStore.readFile(path)
            return { path, workspace: target.name, ...sliceFileLines(content, optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
          }
          case 'write': {
            const path = stringArgument(args, 'path')
            const content = stringArgument(args, 'content', true)
            if (target.giftId) await giftStore.writeFile(target.giftId, path, content)
            else await generalStore.writeFile(path, content)
            return { ok: true, path, workspace: target.name }
          }
          case 'edit': {
            const path = stringArgument(args, 'path')
            const current = target.giftId ? await giftStore.readFile(target.giftId, path) : await generalStore.readFile(path)
            const edit = applyFileEdit(current, stringArgument(args, 'old_string'), stringArgument(args, 'new_string', true), args.replace_all === true)
            if (target.giftId) await giftStore.writeFile(target.giftId, path, edit.content)
            else await generalStore.writeFile(path, edit.content)
            return { ok: true, path, workspace: target.name, replacements: edit.replacements }
          }
          default:
            throw new Error('Unknown file action')
        }
      }
      case 'build': {
        const gift = await this.projectGift()
        if (!gift.hasWorkspace) throw new Error(noProject(gift))
        return this.buildGift(gift)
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
        const named = this.mode === 'general' && args.gift !== undefined ? await resolveGift(stringArgument(args, 'gift')) : undefined
        if (action === 'write' && this.mode === 'general' && args.gift !== undefined) {
          throw new Error('The assistant only reads Gift plans; use work send to change one')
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
        return this.runSubagent(stringArgument(args, 'task'), config, await this.projectGift())
      case 'publish': {
        const gift = await this.projectGift()
        if (!this.lastBuild || this.lastBuild.giftId !== gift.id) throw new Error(`Build ${gift.name} before publishing it`)
        if (!await this.hooks.confirm(`Publish ${gift.name}?`, 'publish')) return { ok: false, error: 'User did not approve publishing' }
        const snapshot = await giftStore.createSnapshot(gift.id, stringArgument(args, 'message'))
        await giftStore.saveBuild(gift.id, snapshot.id, this.lastBuild.artifact.js, this.lastBuild.artifact.css, false)
        const published = await giftStore.publish(gift.id, snapshot.id)
        await this.hooks.onGiftsChanged()
        return { ok: true, gift: published, snapshot }
      }
      default:
        throw new Error(`Unknown tool: ${name}`)
    }
  }

  /** A newly created Gift switches from gift create to the bound development tools immediately. */
  private tools(): ToolList {
    if (this.mode === 'general') return generalTools
    return this.currentGiftId ? projectTools : unboundTools
  }


  /** Assistant files are private; a work session/subagent can only touch its bound Gift. */
  private fileTarget(): FileTarget {
    if (this.subagentGift) return { giftId: this.subagentGift.id, name: this.subagentGift.name }
    if (this.mode === 'general') return { name: 'general workspace' }
    return { giftId: this.giftId(), name: this.currentGiftName }
  }

  /** Build/delegate/publish act only on the current work session or its subagent. */
  private async projectGift(): Promise<Gift> {
    if (this.subagentGift) return this.subagentGift
    if (this.mode === 'general') throw new Error('Development belongs in a Gift work session')
    this.giftId()
    const gift = (await giftStore.listGifts()).find((candidate) => candidate.id === this.currentGiftId)
    if (!gift) throw new Error(`Gift ${this.currentGiftName} no longer exists`)
    return gift
  }

  private planKey(): string {
    if (this.mode === 'general') return GENERAL_PLAN_KEY
    return this.subagentGift?.id ?? this.currentGiftId ?? NEW_GIFT_PLAN_KEY
  }

  private giftId(): string {
    if (!this.currentGiftId) throw new Error('Create a Gift first')
    return this.currentGiftId
  }

  private async selectGift(gift: Gift): Promise<void> {
    this.currentGiftId = gift.id
    this.currentGiftName = gift.name
    this.messages[0] = {
      role: 'system',
      content: `${giftSystemPrompt}\nThis conversation is bound to Gift "${gift.name}" (id: ${gift.id}). Work only on this Gift.`,
    }
    await this.hooks.onGiftSelected(gift)
  }

  private async buildGift(gift: Gift): Promise<unknown> {
    const workspace = await giftStore.getWorkspace(gift.id)
    this.setStatus(`Compiling ${workspace.gift.name}`)
    const result = await compileProject(workspace.files)
    if (result.diagnostics.length || !result.js) return { ok: false, diagnostics: result.diagnostics }
    const buildId = await giftStore.saveBuild(gift.id, undefined, result.js, result.css, true)
    this.lastBuild = { giftId: gift.id, artifact: { buildId, js: result.js, css: result.css } }
    // The first draft build turns the Gift into "unpublished changes" in the lists.
    await this.hooks.onGiftsChanged()
    await preview.openDraft(gift.id, workspace.gift.name, true)
    return { ok: true, buildId, diagnostics: [] }
  }
}
