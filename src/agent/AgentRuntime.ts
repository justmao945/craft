import { compileProject } from '../compiler/compiler'
import { generalStore, giftManifest, giftStore, runtime } from '../native/craft'
import { executeSquareTool, isSquareTool } from './squareTools'
import type { AgentConfig, Gift, BuildArtifact, ChatMessage } from '../types'
import { COMPACTION_STATUS } from './context'
import type { AssistantMessage, ContentPart, ModelMessage } from './context'
import {
  applyFileEdit, contextChars, decodeContextJsonl, encodeContextJsonl, findCompactionCut, sliceFileLines,
} from './context'
import { renderContextImages } from './contextImage'
import { latestReminder, requestAssistant, STOP_MESSAGE } from './modelClient'
import type { RequestControl, ToolList, UsageState } from './modelClient'
import { readUrl, webSearch } from './webTools'
import { giftSystemPrompt, generalSystemPrompt, subagentPrompt } from './prompts'
import { buildStatus, noProject, resolveGift } from './gifts'
import { generalTools, optionalNumber, optionalString, projectTools, stringArgument, subagentTools, ToolArgumentsSchema, unboundTools } from './tools'
import type { ToolArguments } from './tools'
import type { AgentHooks, GiftLayer } from './hooks'

/** Status-literal contract with App.tsx: 'Agent round N: reasoning' and the subagent prefix. */
export const AGENT_ROUND_STATUS_PREFIX = 'Agent round '
export const SUBAGENT_STATUS_PREFIX = 'Subagent: '
/** Status of a run waiting for Craft to come back before it may open a preview. */
export const AWAITING_PREVIEW_STATUS = 'awaiting_preview'

/** Provider context-overflow signatures; matched like omp before forcing a compaction retry. */
function isContextOverflow(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /maximum context length|context[_ ]length|too many tokens|prompt is too long|input (is )?too long/i.test(message)
}

/** Usage-based compaction trigger (omp-style): fire at TRIGGER percent of the model window. */
const DEFAULT_CONTEXT_WINDOW_TOKENS = 1_000_000
const DEFAULT_COMPACTION_PERCENT = 30
const RECENT_CHAR_LIMIT = 20_000
/** Minimum archivable size; below this a threshold pass reclaims too little and would churn archives. */
const MIN_ARCHIVE_CHARS = 20_000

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
  private abortRequested = false
  /** While a subagent runs, its streamed text is a report, not a chat reply. */
  private subagentRunning = false
  /** The Gift the running subagent works on; every Gift-scoped call it makes is its own. */
  private subagentGift: Gift | undefined
  /** Cumulative file operations for the omp-style <files> section in compaction notes. */
  private readonly filesRead = new Set<string>()
  private readonly filesModified = new Set<string>()

  /** omp-style user abort: stop the active run (nested subagents included) at the next round boundary. */
  abort(): void {
    this.abortRequested = true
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

  /** Rebuild model context from the persisted chat history after a cold start. Call before the first run. */
  seedHistory(history: ChatMessage[]): void {
    for (const message of history) {
      if (message.role === 'user') {
        // Images are valid on user messages only; the provider rejects them on assistant ones.
        const content = message.image
          ? [{ type: 'text' as const, text: message.text }, { type: 'image_url' as const, image_url: { url: message.image } }]
          : message.text
        this.messages.push({ role: 'user', content })
      } else if (message.role === 'assistant') {
        this.messages.push({ role: 'assistant', content: message.text })
      }
    }
  }

  /** Full-fidelity JSONL of the live model context (tool calls and reasoning included). */
  serializeContext(): string {
    return encodeContextJsonl(this.messages)
  }

  /** Lossless cold-start restore; the current system prompt replaces stale capability instructions. */
  restoreContext(jsonl: string): void {
    const restored = decodeContextJsonl(jsonl)
    if (restored.length) {
      restored[0] = this.messages[0]
      this.messages = restored
    }
  }

  async run(prompt: string, image?: string): Promise<void> {
    if (this.running) throw new Error('Craft is already working')
    const config = await giftStore.getAgentConfig()
    if (!config.apiKey) throw new Error('Add a model API key in Craft settings first')
    this.running = true
    // DeepSeek vision: the image rides the user message as an image_url part, next to the text.
    const content = image
      ? [{ type: 'text' as const, text: prompt }, { type: 'image_url' as const, image_url: { url: image } }]
      : prompt
    this.messages.push({ role: 'latest_reminder', content: latestReminder() }, { role: 'user', content })
    try {
      const text = await this.runLoop(config, this.messages, () => this.tools(), '', async () => {
        // Checkpoint every round: a process death mid-run loses at most the in-flight round.
        await this.hooks.onContext?.(this.serializeContext())
      })
      this.hooks.onAssistant(text)
    } finally {
      this.running = false
      await this.hooks.onContext?.(this.serializeContext())
      // Cleared once a run is over rather than when one begins, so a stop pressed before the
      // first round still ends that run.
      this.abortRequested = false
    }
  }

  /**
   * Shared main/subagent loop, omp-aligned: no fixed round cap. A turn ends when the model
   * stops calling tools, the user aborts, or a request fails permanently; context pressure
   * is handled by the per-round compaction, not by a budget.
   */
  private async runLoop(config: AgentConfig, messages: ModelMessage[], toolsForRound: () => ToolList, statusPrefix = '', afterRound?: () => Promise<void>): Promise<string> {
    const usage: UsageState = { promptTokens: 0 }
    const contextWindow = config.contextWindow && config.contextWindow > 0 ? config.contextWindow : DEFAULT_CONTEXT_WINDOW_TOKENS
    const percent = config.compactionPercent && config.compactionPercent > 0 && config.compactionPercent <= 100
      ? config.compactionPercent
      : DEFAULT_COMPACTION_PERCENT
    const triggerTokens = Math.floor(contextWindow * percent / 100)
    let pendingScreenshot: string | undefined
    let screenshotMessage: ModelMessage | undefined
    let round = 0
    for (;;) {
      if (this.abortRequested) throw new Error(STOP_MESSAGE)
      await this.compactIfNeeded(messages, usage, triggerTokens)
      this.hooks.onStatus(`${statusPrefix}${AGENT_ROUND_STATUS_PREFIX}${round + 1}: reasoning`)
      round += 1
      const assistant = await this.requestWithRecovery(config, messages, toolsForRound(), usage, triggerTokens)
      if (screenshotMessage) {
        // Only the newest screenshot stays in context; drop the previous one (if not archived already).
        const index = messages.indexOf(screenshotMessage)
        if (index >= 0) messages[index] = { role: 'user', content: '[Previous preview screenshot omitted]' }
        screenshotMessage = undefined
      }
      messages.push(assistant)
      if (!assistant.tool_calls?.length) {
        return assistant.content ?? 'Done'
      }
      for (const call of assistant.tool_calls) {
        this.hooks.onStatus(`${statusPrefix}${call.function.name}`)
        let output: unknown
        try {
          output = await this.executeTool(
            call.function.name,
            ToolArgumentsSchema.parse(JSON.parse(call.function.arguments || '{}')),
            config,
          )
          if (call.function.name === 'screenshot_preview' && typeof output === 'string') pendingScreenshot = output
        } catch (error) {
          output = { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
        messages.push({
          role: 'tool', tool_call_id: call.id,
          content: JSON.stringify(call.function.name === 'screenshot_preview' ? { ok: true, note: 'Screenshot follows' } : output),
        })
      }
      if (pendingScreenshot) {
        const message: ModelMessage = {
          role: 'user',
          content: [
            { type: 'text', text: 'Latest real Craft preview screenshot. Use it to verify layout, then continue testing.' },
            { type: 'image_url', image_url: { url: pendingScreenshot } },
          ],
        }
        messages.push(message)
        screenshotMessage = message
        pendingScreenshot = undefined
      }
      await afterRound?.()
    }
  }

  /**
   * omp-style recovery: on a provider context-overflow error, or a `length` finish reason
   * (output/context cap), compact locally (no model call involved) and retry once. Without
   * progress — nothing archivable — the original failure or truncated message stands.
   */
  private async requestWithRecovery(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, usage: UsageState, triggerTokens: number): Promise<AssistantMessage> {
    // A subagent's partial report is not chat content; only the main conversation streams deltas.
    const control: RequestControl = {
      aborted: () => this.abortRequested,
      onDelta: this.subagentRunning ? undefined : (text) => this.hooks.onDelta?.(text),
    }
    try {
      const assistant = await requestAssistant(config, messages, activeTools, usage, control)
      if (usage.finishReason !== 'length') return assistant
      if (await this.compactIfNeeded(messages, usage, triggerTokens, true)) {
        return await requestAssistant(config, messages, activeTools, usage, control)
      }
      return assistant
    } catch (error) {
      if (!isContextOverflow(error)) throw error
      if (!(await this.compactIfNeeded(messages, usage, triggerTokens, true))) throw error
      return await requestAssistant(config, messages, activeTools, usage, control)
    }
  }

  /**
   * Snapcompact-style maintenance (omp reference): once the provider-reported prompt usage
   * crosses the trigger (compactionPercent of the configured context window, 300k tokens by
   * default), the oldest messages become paged PNG archives (oldest pages dropped past the
   * frame budget); raw JSONL is archived on disk first, so detail stays recoverable.
   * `force` bypasses trigger and minimum-savings for overflow recovery. Usage measured
   * before a compaction no longer describes the context, so it resets here (like omp).
   */
  private async compactIfNeeded(messages: ModelMessage[], usage: UsageState, triggerTokens: number, force = false): Promise<boolean> {
    if (!force && usage.promptTokens < triggerTokens) return false
    const cut = findCompactionCut(messages, RECENT_CHAR_LIMIT)
    const archived = messages.slice(1, cut)
    if (!archived.length) return false
    if (!force && contextChars(archived) < MIN_ARCHIVE_CHARS) return false
    usage.promptTokens = 0
    this.hooks.onStatus(COMPACTION_STATUS)
    await this.hooks.onArchive?.(encodeContextJsonl(archived))
    const { images, droppedPages } = renderContextImages(archived)
    const files = this.fileOperationLines()
    const note = `[Context compacted] ${archived.length} earlier messages are rendered in the attached ${images.length} archive page image(s).`
      + (droppedPages ? ` ${droppedPages} oldest page(s) did not fit the frame budget and are only in the JSONL archive.` : '')
      + ' Full raw JSONL was archived on device; use list_context_archives/read_context_archive to recover details.'
      + (files.length ? `\n\n<files>\n${files.join('\n')}\n</files>` : '')
    const replacement: ModelMessage = {
      role: 'user',
      content: [
        { type: 'text', text: note },
        ...images.map((url): ContentPart => ({ type: 'image_url', image_url: { url } })),
      ],
    }
    messages.splice(1, cut - 1, replacement)
    return true
  }

  /** omp-style cumulative file-operation list: (Read) never modified, (Write) modified unread, (RW) both. */
  private fileOperationLines(): string[] {
    const paths = [...new Set([...this.filesRead, ...this.filesModified])].sort()
    const lines: string[] = []
    for (const path of paths) {
      if (lines.length >= 20) {
        lines.push(`[…${paths.length - 20} files elided…]`)
        break
      }
      const modified = this.filesModified.has(path)
      lines.push(`${path} (${modified ? this.filesRead.has(path) ? 'RW' : 'Write' : 'Read'})`)
    }
    return lines
  }

  private async runSubagent(task: string, config: AgentConfig, gift: Gift): Promise<unknown> {
    const messages: ModelMessage[] = [
      { role: 'system', content: `${subagentPrompt}\nCurrent Gift: "${gift.name}" (id: ${gift.id}).` },
      { role: 'user', content: task },
    ]
    this.subagentRunning = true
    this.subagentGift = gift
    try {
      const report = await this.runLoop(config, messages, () => subagentTools, SUBAGENT_STATUS_PREFIX)
      return { ok: true, report }
    } finally {
      this.subagentRunning = false
      this.subagentGift = undefined
    }
  }

  private async executeTool(name: string, args: ToolArguments, config: AgentConfig): Promise<unknown> {
    if (isSquareTool(name)) return executeSquareTool(name, args, this.hooks)
    switch (name) {
      case 'create_gift': {
        if (this.mode === 'gift' && this.currentGiftId) throw new Error('This conversation cannot create a second Gift')
        const gift = await giftStore.createGift(stringArgument(args, 'name').trim())
        if (this.mode === 'gift') this.selectGift(gift)
        await giftStore.writeFile(gift.id, 'gift.json', giftManifest(gift))
        await this.hooks.onGiftsChanged()
        return this.mode === 'gift'
          ? { ok: true, gift }
          : { ok: true, gift, note: 'Not bound to this conversation: name it in gift to read, write, build and publish it here, or start_gift to continue in its own conversation.' }
      }
      case 'list_gifts': {
        const gifts = await giftStore.listGifts()
        return { gifts: gifts.map((gift) => ({ id: gift.id, name: gift.name, squareId: gift.squareId, project: gift.hasWorkspace, status: buildStatus(gift) })) }
      }
      case 'open_gift': {
        const gift = await this.projectGift(args)
        if (gift.releaseSnapshotId) await runtime.openRelease(gift.id, gift.name)
        else if (gift.hasDraft) await runtime.openDraft(gift.id, gift.name)
        else throw new Error(`"${gift.name}" has no build to open yet`)
        if (this.mode === 'general') this.hooks.onWorkOpened?.(gift)
        return { ok: true, gift: { id: gift.id, name: gift.name } }
      }
      case 'start_gift': {
        if (!this.hooks.onStartGift) throw new Error('Gifts cannot be started from this conversation')
        const named = args.gift === undefined ? undefined : await resolveGift(stringArgument(args, 'gift'))
        const result = await this.hooks.onStartGift(stringArgument(args, 'brief'), named)
        return { ...result, gift: named?.name }
      }
      case 'uninstall_gift':
      case 'delete_gift_project': {
        const layer: GiftLayer = name === 'uninstall_gift' ? 'uninstall' : 'project'
        const gift = await resolveGift(stringArgument(args, 'gift'))
        if (layer === 'uninstall' ? !gift.releaseSnapshotId : !gift.hasWorkspace) {
          throw new Error(`"${gift.name}" has no ${layer === 'uninstall' ? 'installed build to uninstall' : 'development project to delete'}`)
        }
        const approved = await this.hooks.confirm(layer === 'uninstall' ? `Uninstall ${gift.name}?` : `Delete the project of ${gift.name}?`, layer)
        if (!approved) return { ok: false, error: 'User did not approve' }
        await this.hooks.onManageGift?.(gift, layer)
        const left = (await giftStore.listGifts()).find((candidate) => candidate.id === gift.id)
        return { ok: true, gift: left ? { id: left.id, name: left.name, status: buildStatus(left), project: left.hasWorkspace } : null }
      }
      case 'web_search':
        return webSearch(config, stringArgument(args, 'query'), Math.min(10, optionalNumber(args, 'count') ?? 5), args.need_content === true)
      case 'read_url':
        return readUrl(config, stringArgument(args, 'url'))
      case 'list_files': {
        const target = await this.fileTarget(args)
        return { files: target.giftId ? await giftStore.listFiles(target.giftId) : await generalStore.listFiles() }
      }
      case 'read_file': {
        const target = await this.fileTarget(args)
        const path = stringArgument(args, 'path')
        const content = target.giftId ? await giftStore.readFile(target.giftId, path) : await generalStore.readFile(path)
        this.filesRead.add(this.fileKey(target, path))
        return { path, workspace: target.name, ...sliceFileLines(content, optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
      }
      case 'write_file': {
        const target = await this.fileTarget(args)
        const path = stringArgument(args, 'path')
        const content = stringArgument(args, 'content', true)
        if (target.giftId) await giftStore.writeFile(target.giftId, path, content)
        else await generalStore.writeFile(path, content)
        this.filesModified.add(this.fileKey(target, path))
        return { ok: true, path, workspace: target.name }
      }
      case 'edit_file': {
        const target = await this.fileTarget(args)
        const path = stringArgument(args, 'path')
        const current = target.giftId ? await giftStore.readFile(target.giftId, path) : await generalStore.readFile(path)
        const edit = applyFileEdit(current, stringArgument(args, 'old_string'), stringArgument(args, 'new_string', true), args.replace_all === true)
        if (target.giftId) await giftStore.writeFile(target.giftId, path, edit.content)
        else await generalStore.writeFile(path, edit.content)
        this.filesModified.add(this.fileKey(target, path))
        return { ok: true, path, workspace: target.name, replacements: edit.replacements }
      }
      case 'build_gift': {
        const gift = await this.projectGift(args)
        if (!gift.hasWorkspace) throw new Error(noProject(gift))
        return this.buildGift(gift)
      }
      case 'inspect_preview':
        return this.withPreview(() => runtime.inspect())
      case 'screenshot_preview':
        return this.withPreview(() => runtime.screenshot())
      case 'click_preview':
        return this.withPreview(async () => {
          await runtime.click({ testId: optionalString(args, 'testId'), text: optionalString(args, 'text') })
          return { ok: true }
        })
      case 'input_preview':
        return this.withPreview(async () => {
          await runtime.input({
            testId: optionalString(args, 'testId'),
            label: optionalString(args, 'label'),
            value: stringArgument(args, 'value', true),
          })
          return { ok: true }
        })
      case 'preview_logs':
        return this.withPreview(async () => ({ logs: await runtime.logs() }))
      case 'list_context_archives':
        return { files: this.mode === 'general' ? await generalStore.listContextArchives() : await giftStore.listContextArchives(this.giftId()) }
      case 'read_context_archive': {
        const file = stringArgument(args, 'file')
        const jsonl = this.mode === 'general' ? await generalStore.readContextArchive(file) : await giftStore.readContextArchive(this.giftId(), file)
        return { file, ...sliceFileLines(jsonl, optionalNumber(args, 'offset'), optionalNumber(args, 'limit') ?? 40) }
      }
      case 'delegate_task':
        return this.runSubagent(stringArgument(args, 'task'), config, await this.projectGift(args))
      case 'publish_gift': {
        const gift = await this.projectGift(args)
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

  /** The tools of the current round; a Gift bound by create_gift in this run opens its tools at once. */
  private tools(): ToolList {
    if (this.mode === 'general') return generalTools
    return this.currentGiftId ? projectTools : unboundTools
  }


  /** The workspace a file tool acts on: the subagent's Gift, the bound Gift, or in the assistant conversation the Gift `gift` names, else the general workspace. */
  private async fileTarget(args: ToolArguments): Promise<FileTarget> {
    if (this.subagentGift) return { giftId: this.subagentGift.id, name: this.subagentGift.name }
    if (this.mode !== 'general') {
      if (args.gift !== undefined) {
        const named = await resolveGift(stringArgument(args, 'gift'))
        if (named.id !== this.currentGiftId) throw new Error(`This conversation is bound to ${this.currentGiftName}, not to ${named.name}`)
      }
      return { giftId: this.giftId(), name: this.currentGiftName }
    }
    if (args.gift === undefined) return { name: 'general workspace' }
    const gift = await resolveGift(stringArgument(args, 'gift'))
    if (!gift.hasWorkspace) throw new Error(noProject(gift))
    return { giftId: gift.id, name: gift.name }
  }

  /** The Gift a build, publish, delegation or open acts on: the subagent's, the bound one, or the one the assistant names in `gift`. */
  private async projectGift(args: ToolArguments): Promise<Gift> {
    if (this.subagentGift) return this.subagentGift
    if (this.mode === 'general') {
      if (args.gift === undefined) throw new Error('Name the Gift in gift: its id or exact name, as list_gifts shows')
      return resolveGift(stringArgument(args, 'gift'))
    }
    this.giftId()
    const gift = (await giftStore.listGifts()).find((candidate) => candidate.id === this.currentGiftId)
    if (!gift) throw new Error(`Gift ${this.currentGiftName} no longer exists`)
    return gift
  }

  /** A file's name in the compaction notes; the assistant conversation may touch several Gifts, so theirs are prefixed. */
  private fileKey(target: FileTarget, path: string): string {
    return this.mode === 'general' && target.giftId ? `${target.giftId}/${path}` : path
  }

  private giftId(): string {
    if (!this.currentGiftId) throw new Error('Create a Gift first')
    return this.currentGiftId
  }

  private selectGift(gift: Gift): void {
    this.currentGiftId = gift.id
    this.currentGiftName = gift.name
    this.messages[0] = {
      role: 'system',
      content: `${giftSystemPrompt}\nThis conversation is bound to Gift "${gift.name}" (id: ${gift.id}). Work only on this Gift.`,
    }
    this.hooks.onGiftSelected(gift)
  }

  private async buildGift(gift: Gift): Promise<unknown> {
    const workspace = await giftStore.getWorkspace(gift.id)
    this.hooks.onStatus(`Compiling ${workspace.gift.name}`)
    const result = await compileProject(workspace.files)
    if (result.diagnostics.length || !result.js) return { ok: false, diagnostics: result.diagnostics }
    const buildId = await giftStore.saveBuild(gift.id, undefined, result.js, result.css, true)
    this.lastBuild = { giftId: gift.id, artifact: { buildId, js: result.js, css: result.css } }
    // The first draft build turns the Gift into "unpublished changes" in the lists.
    await this.hooks.onGiftsChanged()
    await this.hooks.beforePreview?.()
    await runtime.openDraft(gift.id, workspace.gift.name)
    return { ok: true, buildId, diagnostics: [] }
  }

  /** The preview tools act on the screen, so they wait until this conversation is the one on show. */
  private async withPreview<T>(tool: () => Promise<T>): Promise<T> {
    await this.hooks.beforePreview?.()
    return tool()
  }
}
