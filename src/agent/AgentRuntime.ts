import { CapacitorHttp } from '@capacitor/core'
import { z } from 'zod'
import { compileProject } from '../compiler/compiler'
import { DEEPSEEK_API_ORIGIN, generalStore, giftManifest, giftStore, runtime } from '../native/craft'
import type { AgentConfig, Gift, BuildArtifact, ChatMessage } from '../types'
import { COMPACTION_STATUS } from './context'
import type { AssistantMessage, ContentPart, ModelMessage } from './context'
import {
  applyFileEdit, contextChars, decodeContextJsonl, encodeContextJsonl, findCompactionCut, sliceFileLines,
} from './context'
import { renderContextImages } from './contextImage'

/** Status-literal contract with App.tsx: 'Agent round N: reasoning' and the subagent prefix. */
export const AGENT_ROUND_STATUS_PREFIX = 'Agent round '
export const SUBAGENT_STATUS_PREFIX = 'Subagent: '
/** Status of a run waiting for its conversation to come back on screen before it may open a preview. */
export const AWAITING_PREVIEW_STATUS = 'awaiting_preview'

type ToolArguments = Record<string, unknown>

const AssistantMessageSchema = z.object({
  role: z.literal('assistant'),
  content: z.string().nullish(),
  reasoning_content: z.string().nullish(),
  tool_calls: z.array(z.object({
    id: z.string(),
    // The provider requires the call kind back on every echoed message.
    type: z.string().default('function'),
    function: z.object({ name: z.string(), arguments: z.string() }),
  })).optional(),
})
const AssistantResponseSchema = z.object({
  choices: z.array(z.object({
    message: AssistantMessageSchema,
    finish_reason: z.string().optional(),
  })).min(1),
  usage: z.object({ prompt_tokens: z.number() }).optional(),
})
const ModelErrorSchema = z.object({ error: z.object({ message: z.string() }) })
/** One SSE chunk of a streaming completion: text deltas and tool-call fragments by index. */
const StreamChunkSchema = z.object({
  choices: z.array(z.object({
    delta: z.object({
      content: z.string().nullish(),
      tool_calls: z.array(z.object({
        index: z.number(),
        id: z.string().optional(),
        function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional(),
      })).optional(),
    }).nullish(),
    finish_reason: z.string().nullish(),
  })).optional(),
  // Null on every chunk but the last one when stream_options.include_usage is set.
  usage: z.object({ prompt_tokens: z.number() }).nullish(),
  // A generation failure ends the stream with this field and empty choices, without [DONE].
  error: z.object({ message: z.string() }).optional(),
})
const ToolArgumentsSchema = z.record(z.string(), z.unknown())

/** DeepSeek user metadata marker (latest_reminder): date, weekday, platform and UI language.
 *  Location stays empty; one is pushed with each user message and replayed with the history. */
function latestReminder(): string {
  const chinese = navigator.language.toLowerCase().startsWith('zh')
  const now = new Date()
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const weekday = now.toLocaleDateString(chinese ? 'zh-CN' : 'en-US', { weekday: 'long' })
  return `${date},${weekday},,App,${chinese ? '中文' : 'English'}`
}

/** Web search / page fetch response shapes of the DeepSeek Search & Fetch APIs. */
const SearchResponseSchema = z.object({
  results: z.array(z.object({
    title: z.string().default(''),
    url: z.string(),
    snippet: z.string().default(''),
    summary: z.string().default(''),
    content: z.string().default(''),
    site_name: z.string().nullish(),
    date: z.string().nullish(),
  })),
})
const FetchResponseSchema = z.object({ title: z.string().default(''), content: z.string().default('') })

/** Bounds one page of text handed to the model; the rest is named as truncated. */
function capText(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…[truncated ${text.length - limit} characters]` : text
}

export const STOP_MESSAGE = 'Craft was stopped by the user'

/** Per-runLoop provider telemetry: the live prompt usage drives the compaction trigger. */
interface UsageState {
  promptTokens: number
  finishReason?: string
}

/** Provider context-overflow signatures; matched like omp before forcing a compaction retry. */
function isContextOverflow(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /maximum context length|context[_ ]length|too many tokens|prompt is too long|input (is )?too long/i.test(message)
}

/** Wire form of a context message; tool calls saved before their kind was kept gain it here. */
function toProviderMessage(message: ModelMessage): ModelMessage {
  if (message.role !== 'assistant' || !message.tool_calls) return message
  return { ...message, tool_calls: message.tool_calls.map((call) => ({ ...call, type: call.type ?? 'function' })) }
}

function stringArgument(args: ToolArguments, key: string, allowEmpty = false): string {
  const value = args[key]
  if (typeof value !== 'string' || (!allowEmpty && !value)) {
    throw new Error(`Tool argument ${key} must be a string`)
  }
  return value
}

function optionalString(args: ToolArguments, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' && value ? value : undefined
}

function optionalNumber(args: ToolArguments, key: string): number | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    throw new Error(`Tool argument ${key} must be a positive number`)
  }
  return value
}

export interface AgentHooks {
  onStatus: (text: string) => void
  /** Assistant text accumulated so far while the response streams in; not persisted. */
  onDelta?: (text: string) => void
  onAssistant: (text: string) => void
  onGiftsChanged: () => Promise<void>
  onGiftSelected: (app: Gift) => void
  confirm: (action: string) => Promise<boolean>
  /** Full JSONL transcript after each run; host persists it per project. */
  onContext?: (jsonl: string) => Promise<void>
  /** Raw JSONL of messages dropped by a compaction, archived as a new file. */
  onArchive?: (jsonl: string) => Promise<void>
  /**
   * Runs before a preview is opened or used, and resolves once the preview may take the screen
   * (its conversation is on show and Craft is in front). Rejects to end the run when the user
   * stopped it meanwhile.
   */
  beforePreview?: () => Promise<void>
  /** The home chat handed a request to a Gift; resolves false while that conversation is busy. */
  onStartGift?: (brief: string, gift: Gift | undefined) => Promise<boolean>
  /** A Gift was opened for the user; the home chat shows it as a card. */
  onWorkOpened?: (gift: Gift) => void
}

const giftSystemPrompt = `You are Craft, a self-developed mobile coding agent running on Android.
Craft is a host app made of Gifts: self-contained feature modules (tools, utilities, games) living inside Craft, never standalone APKs.
Each Gift conversation belongs to exactly one Gift. If none is bound yet, call create_gift once with a short name derived from the user's request; the conversation then stays bound to that Gift. Never create additional Gifts in a bound conversation.
Use tools to create and modify real modules. Never substitute printed code for tool execution.
web_search and read_url are available when outside references or documentation are needed.
The module entry is src/main.tsx. Available imports: react, react-dom/client, react/jsx-runtime, @craft/sdk.
Every module must mount with createRoot(document.getElementById('root')!).render(<App />).
@craft/sdk exposes storage.get(name, fallback), storage.set(name, value), and storage.remove(name), namespaced per Gift.
Use accessible labels and data-testid attributes for important controls. Keep styling in src/styles.css.
After writing or changing code, call build_gift, inspect_preview and screenshot_preview. Test the main flow with click_preview/input_preview and logs. Never claim a test passed without tool evidence.
Prefer edit_file for targeted changes and write_file for new files or full rewrites. read_file supports offset/limit line ranges.
When earlier context was compacted into page images, fine detail may live in JSONL archives: list_context_archives and read_context_archive recover it.
For a focused independent subtask (a self-contained module, or an isolated build/test/fix cycle) you may call delegate_task. A subagent works in its own context on the same Gift and returns a report. Do not delegate the whole request.
Do not publish until the build and main-flow test succeed. Publishing commits the workspace to the Gift's git repository and requires user confirmation.
Keep responses concise and in the user's language.`

const generalSystemPrompt = `You are Craft, the user's assistant inside the Craft app, in one persistent general conversation.
Answer questions, brainstorm, explain, write and reason normally. Keep responses concise and in the user's language.
Use web_search for current facts, news and references, and read_url to read a page the user links or a search result; cite the sources you used with their URLs.
The user's Gifts (tools, modules and games built in Craft) are yours to run: list_gifts shows them with ids and status; open_gift opens one for the user. When the user wants to use a tool ("open the ledger"), open it rather than describing it.
To build a new tool, or to change an existing one, call start_gift with a self-contained brief in the user's language and the Gift named in gift when it exists. The Gift's own conversation then opens and does the work there; a started request is not repeated here.
This conversation has a fixed private workspace for drafts, notes and other files, independent from every Gift. Use list_files, read_file, write_file and edit_file when file work is useful; paths are relative to that workspace. Never access or claim access to a Gift workspace from this mode.
The conversation, full model context and general workspace files persist across app restarts. Compacted history can be recovered with list_context_archives and read_context_archive.`

const subagentPrompt = `You are a Craft subagent. The main agent delegated a focused subtask in the current Gift (a feature module inside Craft).
Work autonomously with the file, build and preview tools. You cannot publish, create Gifts or delegate further.
The module entry is src/main.tsx. Available imports: react, react-dom/client, react/jsx-runtime, @craft/sdk.
Every module must mount with createRoot(document.getElementById('root')!).render(<App />).
@craft/sdk exposes storage.get(name, fallback), storage.set(name, value), and storage.remove(name).
Use accessible labels and data-testid attributes for important controls. Keep styling in src/styles.css.
Never claim a test passed without tool evidence.
Finish with a concise report for the main agent: files changed, build/test evidence, remaining issues.`

/** The Gift a general-chat tool named: by id, or by exact name (case-insensitive). */
async function resolveGift(key: string): Promise<Gift> {
  const wanted = key.trim().toLocaleLowerCase()
  const matches = (await giftStore.listGifts()).filter((gift) => gift.id === key.trim() || gift.name.toLocaleLowerCase() === wanted)
  if (matches.length === 1) return matches[0]
  throw new Error(matches.length
    ? `Several Gifts match. Pick one: ${matches.map((gift) => `${gift.name} (${gift.id})`).join(', ')}`
    : `No Gift matches "${key}". list_gifts shows the names and ids.`)
}

const toolDefinitions = [
  { name: 'create_gift', description: 'Create the Gift (feature module) for this conversation. Only available before a Gift is bound.', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'list_files', description: 'List files in the current workspace', parameters: { type: 'object', properties: {} } },
  { name: 'read_file', description: 'Read a workspace file. Use offset/limit (1-based line numbers) to page through large files.', parameters: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 } }, required: ['path'] } },
  { name: 'write_file', description: 'Create or completely replace a workspace file', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'edit_file', description: 'Replace an exact string in a workspace file. old_string must match exactly once unless replace_all is true. Prefer this over write_file for targeted changes.', parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['path', 'old_string', 'new_string'] } },
  { name: 'build_gift', description: 'Compile the multi-file TSX project, save a draft and open its real preview', parameters: { type: 'object', properties: {} } },
  { name: 'inspect_preview', description: 'Read the rendered app semantic UI tree', parameters: { type: 'object', properties: {} } },
  { name: 'screenshot_preview', description: 'Capture the actual native preview screen for visual inspection', parameters: { type: 'object', properties: {} } },
  { name: 'click_preview', description: 'Click a preview control by testId or visible text', parameters: { type: 'object', properties: { testId: { type: 'string' }, text: { type: 'string' } } } },
  { name: 'input_preview', description: 'Enter text into a preview input by testId or label', parameters: { type: 'object', properties: { testId: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' } }, required: ['value'] } },
  { name: 'preview_logs', description: 'Read preview console messages and runtime errors', parameters: { type: 'object', properties: {} } },
  { name: 'list_context_archives', description: 'List archived pre-compaction transcripts (full-fidelity JSONL) for this project', parameters: { type: 'object', properties: {} } },
  { name: 'read_context_archive', description: 'Recover earlier conversation/tool detail from a compaction archive. Lines are JSONL messages; use offset/limit to page.', parameters: { type: 'object', properties: { file: { type: 'string' }, offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 } }, required: ['file'] } },
  { name: 'delegate_task', description: 'Delegate a focused implementation or verification subtask to a subagent with its own context. The subagent shares the current project but cannot publish or delegate.', parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] } },
  { name: 'publish_gift', description: 'Snapshot and publish the tested draft after user confirmation', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } },
  { name: 'list_gifts', description: "List the user's Gifts (tools built in Craft) with id, name and build status", parameters: { type: 'object', properties: {} } },
  { name: 'open_gift', description: 'Open a Gift for the user: its published build, else the draft. gift is the id or the exact name from list_gifts.', parameters: { type: 'object', properties: { gift: { type: 'string' } }, required: ['gift'] } },
  { name: 'start_gift', description: 'Hand a request to a Gift that builds or changes it in its own conversation, which opens for the user: a new Gift, or the one named in gift. brief is a self-contained brief in the user\'s language.', parameters: { type: 'object', properties: { brief: { type: 'string' }, gift: { type: 'string' } }, required: ['brief'] } },
  { name: 'web_search', description: 'Search the web (DeepSeek Search API) for current facts, news or references. Returns titles, urls, snippets and model-oriented summaries; need_content also returns capped page text.', parameters: { type: 'object', properties: { query: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 10 }, need_content: { type: 'boolean' } }, required: ['query'] } },
  { name: 'read_url', description: 'Read one web page as Markdown (DeepSeek Fetch API): a URL the user sent, or a search result that needs its full text.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
] as const
const tools = toolDefinitions.map((definition) => ({ type: 'function', function: definition }))

const PREVIEW_TOOL_NAMES = ['list_files', 'read_file', 'write_file', 'edit_file', 'build_gift', 'inspect_preview', 'screenshot_preview', 'click_preview', 'input_preview', 'preview_logs']
const ARCHIVE_TOOL_NAMES = ['list_context_archives', 'read_context_archive']
const WEB_TOOL_NAMES = ['web_search', 'read_url']
const PROJECT_TOOL_NAMES = [...PREVIEW_TOOL_NAMES, ...ARCHIVE_TOOL_NAMES, 'delegate_task', 'publish_gift', ...WEB_TOOL_NAMES]
const SUBAGENT_TOOL_NAMES = [...PREVIEW_TOOL_NAMES, ...ARCHIVE_TOOL_NAMES, ...WEB_TOOL_NAMES]

function toolsNamed(names: readonly string[]) {
  return tools.filter((tool) => names.includes(tool.function.name))
}

const unboundTools = toolsNamed(['create_gift'])
const GENERAL_TOOL_NAMES = ['list_gifts', 'open_gift', 'start_gift', 'list_files', 'read_file', 'write_file', 'edit_file', ...ARCHIVE_TOOL_NAMES, ...WEB_TOOL_NAMES]
const generalTools = toolsNamed(GENERAL_TOOL_NAMES)
const projectTools = toolsNamed(PROJECT_TOOL_NAMES)
const subagentTools = toolsNamed(SUBAGENT_TOOL_NAMES)

/** Usage-based compaction trigger (omp-style): fire at TRIGGER percent of the model window. */
const DEFAULT_CONTEXT_WINDOW_TOKENS = 1_000_000
const DEFAULT_COMPACTION_PERCENT = 30
const RECENT_CHAR_LIMIT = 20_000
/** Minimum archivable size; below this a threshold pass reclaims too little and would churn archives. */
const MIN_ARCHIVE_CHARS = 20_000

export class AgentRuntime {
  private messages: ModelMessage[] = [{ role: 'system', content: giftSystemPrompt }]
  private currentGiftId: string | undefined
  private currentGiftName = ''
  private lastBuild: { giftId: string; artifact: BuildArtifact } | undefined
  private running = false
  private abortRequested = false
  /** While a subagent runs, its streamed text is a report, not a chat reply. */
  private subagentRunning = false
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
      if (message.role === 'user' || message.role === 'assistant') {
        this.messages.push({ role: message.role, content: message.text })
      }
    }
  }

  /** Full-fidelity JSONL of the live model context (tool calls and reasoning included). */
  serializeContext(): string {
    return encodeContextJsonl(this.messages)
  }

  /** Lossless cold-start restore; falls back to seedHistory only for legacy conversations. */
  restoreContext(jsonl: string): void {
    const restored = decodeContextJsonl(jsonl)
    if (restored.length) this.messages = restored
  }

  async run(prompt: string): Promise<void> {
    if (this.running) throw new Error('Craft is already working')
    const config = await giftStore.getAgentConfig()
    if (!config.apiKey) throw new Error('Add a model API key in Craft settings first')
    this.running = true
    this.messages.push({ role: 'latest_reminder', content: latestReminder() }, { role: 'user', content: prompt })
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
  private async runLoop(config: AgentConfig, messages: ModelMessage[], toolsForRound: () => typeof tools, statusPrefix = '', afterRound?: () => Promise<void>): Promise<string> {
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
  private async requestWithRecovery(config: AgentConfig, messages: ModelMessage[], activeTools: typeof tools, usage: UsageState, triggerTokens: number): Promise<AssistantMessage> {
    try {
      const assistant = await this.requestAssistant(config, messages, activeTools, usage)
      if (usage.finishReason !== 'length') return assistant
      if (await this.compactIfNeeded(messages, usage, triggerTokens, true)) {
        return await this.requestAssistant(config, messages, activeTools, usage)
      }
      return assistant
    } catch (error) {
      if (!isContextOverflow(error)) throw error
      if (!(await this.compactIfNeeded(messages, usage, triggerTokens, true))) throw error
      return await this.requestAssistant(config, messages, activeTools, usage)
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

  private async runSubagent(task: string, config: AgentConfig): Promise<unknown> {
    const messages: ModelMessage[] = [
      { role: 'system', content: `${subagentPrompt}\nCurrent Gift: "${this.currentGiftName}" (id: ${this.currentGiftId}).` },
      { role: 'user', content: task },
    ]
    this.subagentRunning = true
    try {
      const report = await this.runLoop(config, messages, () => subagentTools, SUBAGENT_STATUS_PREFIX)
      return { ok: true, report }
    } finally {
      this.subagentRunning = false
    }
  }

  private async requestAssistant(config: AgentConfig, messages: ModelMessage[], activeTools: typeof tools, usage: UsageState): Promise<AssistantMessage> {
    // A subagent's partial report is not chat content; only the main conversation streams.
    if (this.subagentRunning) return this.requestAssistantBuffered(config, messages, activeTools, usage)
    return this.requestAssistantStream(config, messages, activeTools, usage)
  }

  /**
   * Streams one completion over WebView fetch (the provider answers the CORS preflight), so the
   * chat shows the reply as it is written. When fetch cannot even start (CORS, no streaming stack)
   * the request never reached the provider and the native one-shot request answers instead.
   */
  private async requestAssistantStream(config: AgentConfig, messages: ModelMessage[], activeTools: typeof tools, usage: UsageState): Promise<AssistantMessage> {
    const { baseUrl, apiKey, model, reasoningEffort } = config
    if (!baseUrl.startsWith('https://')) throw new Error('Model endpoint must use HTTPS')
    if (this.abortRequested) throw new Error(STOP_MESSAGE)
    const body = {
      model, messages: messages.map(toProviderMessage), reasoning_effort: reasoningEffort,
      stream: true, stream_options: { include_usage: true },
      ...(activeTools.length ? { tools: activeTools, tool_choice: 'auto' } : {}),
    }
    // Unlike CapacitorHttp, fetch cancels for real: stop aborts the request itself.
    const controller = new AbortController()
    const timer = setInterval(() => { if (this.abortRequested) controller.abort() }, 200)
    let response: Response
    try {
      response = await fetch(baseUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch {
      clearInterval(timer)
      if (this.abortRequested) throw new Error(STOP_MESSAGE)
      return this.requestAssistantBuffered(config, messages, activeTools, usage)
    }
    try {
      if (response.status < 200 || response.status >= 300) {
        const apiError = ModelErrorSchema.safeParse(await response.json())
        throw new Error(apiError.success ? apiError.data.error.message : `Model request failed (${response.status})`)
      }
      if (!response.body) throw new Error('Model response has no stream')
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      let content = ''
      const calls: { id: string; name: string; arguments: string }[] = []
      let finishReason: string | undefined
      for (;;) {
        const { done, value } = await reader.read()
        buffer += value ?? ''
        const lines = buffer.split('\n')
        buffer = done ? '' : lines.pop() ?? ''
        for (const line of lines) {
          const data = line.trim()
          if (!data.startsWith('data:')) continue
          const payload = data.slice(5).trim()
          if (payload === '[DONE]') continue
          const chunk = StreamChunkSchema.parse(JSON.parse(payload))
          if (chunk.error) throw new Error(chunk.error.message)
          if (chunk.usage) usage.promptTokens = chunk.usage.prompt_tokens
          for (const choice of chunk.choices ?? []) {
            if (choice.finish_reason) finishReason = choice.finish_reason
            const delta = choice.delta
            if (!delta) continue
            if (delta.content) {
              content += delta.content
              this.hooks.onDelta?.(content)
            }
            for (const call of delta.tool_calls ?? []) {
              const target = (calls[call.index] ??= { id: '', name: '', arguments: '' })
              if (call.id) target.id = call.id
              if (call.function?.name) target.name += call.function.name
              if (call.function?.arguments) target.arguments += call.function.arguments
            }
          }
        }
        if (done) break
      }
      usage.finishReason = finishReason
      const assistant: AssistantMessage = { role: 'assistant', content: content || null }
      if (calls.length) {
        assistant.tool_calls = calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }))
      }
      return assistant
    } catch (error) {
      if (this.abortRequested) throw new Error(STOP_MESSAGE)
      throw error
    } finally {
      clearInterval(timer)
    }
  }

  private async requestAssistantBuffered(config: AgentConfig, messages: ModelMessage[], activeTools: typeof tools, usage: UsageState): Promise<AssistantMessage> {
    const { baseUrl, apiKey, model, reasoningEffort } = config
    if (!baseUrl.startsWith('https://')) throw new Error('Model endpoint must use HTTPS')
    if (this.abortRequested) throw new Error(STOP_MESSAGE)
    const body = {
      model, messages: messages.map(toProviderMessage), reasoning_effort: reasoningEffort,
      ...(activeTools.length ? { tools: activeTools, tool_choice: 'auto' } : {}),
    }
    // CapacitorHttp bypasses WebView CORS and keeps all traffic on the native stack.
    // It has no AbortSignal, so a stop detaches from the request instead of cancelling
    // the native call (omp cancels outright): the loop returns immediately, the stray
    // response is discarded when it eventually settles.
    const httpPromise = CapacitorHttp.post({
      url: baseUrl,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      data: body,
    })
    const { promise: stopPromise, reject: rejectStop } = Promise.withResolvers<never>()
    const timer = setInterval(() => {
      if (this.abortRequested) {
        clearInterval(timer)
        rejectStop(new Error(STOP_MESSAGE))
      }
    }, 200)
    httpPromise.then(() => clearInterval(timer), () => clearInterval(timer))
    const response = await Promise.race([httpPromise, stopPromise])
    const status = response.status
    const payload: unknown = response.data
    if (status < 200 || status >= 300) {
      const apiError = ModelErrorSchema.safeParse(payload)
      throw new Error(apiError.success ? apiError.data.error.message : `Model request failed (${status})`)
    }
    const parsed = AssistantResponseSchema.parse(payload)
    if (parsed.usage) usage.promptTokens = parsed.usage.prompt_tokens
    usage.finishReason = parsed.choices[0]?.finish_reason
    return parsed.choices[0].message
  }

  /** DeepSeek Search / Fetch API call: bearer JSON POST on the native stack, as the buffered chat. */
  private async deepseekTool(config: AgentConfig, path: string, data: Record<string, unknown>): Promise<unknown> {
    const response = await CapacitorHttp.post({
      url: `${DEEPSEEK_API_ORIGIN}${path}`,
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      data,
    })
    if (response.status < 200 || response.status >= 300) {
      const apiError = ModelErrorSchema.safeParse(response.data)
      throw new Error(apiError.success ? apiError.data.error.message : `DeepSeek tool request failed (${response.status})`)
    }
    return response.data
  }

  private async executeTool(name: string, args: ToolArguments, config: AgentConfig): Promise<unknown> {
    if (this.mode === 'general' && !GENERAL_TOOL_NAMES.includes(name)) {
      throw new Error(`Tool is not available in the general conversation: ${name}`)
    }
    switch (name) {
      case 'list_gifts': {
        const gifts = await giftStore.listGifts()
        return { gifts: gifts.map((gift) => ({ id: gift.id, name: gift.name, status: gift.releaseSnapshotId ? (gift.hasDraft ? 'published, with unpublished changes' : 'published') : gift.hasDraft ? 'draft, not published' : 'no build yet' })) }
      }
      case 'open_gift': {
        const gift = await resolveGift(stringArgument(args, 'gift'))
        if (gift.releaseSnapshotId) await runtime.openRelease(gift.id, gift.name)
        else if (gift.hasDraft) await runtime.openDraft(gift.id, gift.name)
        else throw new Error(`"${gift.name}" has no build to open yet`)
        this.hooks.onWorkOpened?.(gift)
        return { ok: true, gift }
      }
      case 'start_gift': {
        if (!this.hooks.onStartGift) throw new Error('Gifts cannot be started from this conversation')
        const named = args.gift === undefined ? undefined : await resolveGift(stringArgument(args, 'gift'))
        const started = await this.hooks.onStartGift(stringArgument(args, 'brief'), named)
        return { started, gift: named?.name }
      }
      case 'web_search': {
        const query = stringArgument(args, 'query')
        const count = Math.min(10, optionalNumber(args, 'count') ?? 5)
        const needContent = args.need_content === true
        const payload = SearchResponseSchema.parse(await this.deepseekTool(config, '/v1/tools/search', { query, count, need_content: needContent }))
        return {
          results: payload.results.map((result) => ({
            title: result.title, url: result.url, snippet: result.snippet, summary: result.summary,
            siteName: result.site_name ?? undefined, date: result.date ?? undefined,
            ...(needContent ? { content: capText(result.content, 4000) } : {}),
          })),
        }
      }
      case 'read_url': {
        const page = FetchResponseSchema.parse(await this.deepseekTool(config, '/v1/tools/fetch', { url: stringArgument(args, 'url') }))
        return { title: page.title, content: capText(page.content, 8000) }
      }
      case 'create_gift': {
        if (this.mode !== 'gift' || this.currentGiftId) throw new Error('This conversation cannot create a Gift')
        const gift = await giftStore.createGift(stringArgument(args, 'name').trim())
        this.selectGift(gift)
        await giftStore.writeFile(gift.id, 'gift.json', giftManifest(gift))
        await this.hooks.onGiftsChanged()
        return { ok: true, gift }
      }
      case 'list_files':
        return { files: this.mode === 'general' ? await generalStore.listFiles() : await giftStore.listFiles(this.giftId()) }
      case 'read_file': {
        const path = stringArgument(args, 'path')
        const content = this.mode === 'general' ? await generalStore.readFile(path) : await giftStore.readFile(this.giftId(), path)
        this.filesRead.add(path)
        return { path, ...sliceFileLines(content, optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
      }
      case 'write_file': {
        const path = stringArgument(args, 'path')
        const content = stringArgument(args, 'content', true)
        if (this.mode === 'general') await generalStore.writeFile(path, content)
        else await giftStore.writeFile(this.giftId(), path, content)
        this.filesModified.add(path)
        return { ok: true, path }
      }
      case 'edit_file': {
        const path = stringArgument(args, 'path')
        const current = this.mode === 'general' ? await generalStore.readFile(path) : await giftStore.readFile(this.giftId(), path)
        const edit = applyFileEdit(current, stringArgument(args, 'old_string'), stringArgument(args, 'new_string', true), args.replace_all === true)
        if (this.mode === 'general') await generalStore.writeFile(path, edit.content)
        else await giftStore.writeFile(this.giftId(), path, edit.content)
        this.filesModified.add(path)
        return { ok: true, path, replacements: edit.replacements }
      }
      case 'build_gift':
        return this.buildCurrentGift()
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
        return this.runSubagent(stringArgument(args, 'task'), config)
      case 'publish_gift': {
        if (!this.lastBuild || this.lastBuild.giftId !== this.giftId()) throw new Error('Build the Gift before publishing')
        if (!await this.hooks.confirm(`Publish ${this.currentGiftName}?`)) return { ok: false, error: 'User did not approve publishing' }
        const snapshot = await giftStore.createSnapshot(this.giftId(), stringArgument(args, 'message'))
        await giftStore.saveBuild(this.giftId(), snapshot.id, this.lastBuild.artifact.js, this.lastBuild.artifact.css, false)
        const gift = await giftStore.publish(this.giftId(), snapshot.id)
        await this.hooks.onGiftsChanged()
        return { ok: true, gift, snapshot }
      }
      default:
        throw new Error(`Unknown tool: ${name}`)
    }
  }

  /** The tools of the current round; a Gift bound by create_gift in this run opens its tools at once. */
  private tools(): typeof tools {
    return this.currentGiftId ? projectTools : this.mode === 'general' ? generalTools : unboundTools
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

  private async buildCurrentGift(): Promise<unknown> {
    const giftId = this.giftId()
    const workspace = await giftStore.getWorkspace(giftId)
    this.hooks.onStatus(`Compiling ${workspace.gift.name}`)
    const result = await compileProject(workspace.files)
    if (result.diagnostics.length || !result.js) return { ok: false, diagnostics: result.diagnostics }
    const buildId = await giftStore.saveBuild(giftId, undefined, result.js, result.css, true)
    this.lastBuild = { giftId, artifact: { buildId, js: result.js, css: result.css } }
    // The first draft build turns the Gift into "unpublished changes" in the lists.
    await this.hooks.onGiftsChanged()
    await this.hooks.beforePreview?.()
    await runtime.openDraft(giftId, workspace.gift.name)
    return { ok: true, buildId, diagnostics: [] }
  }

  /** The preview tools act on the screen, so they wait until this conversation is the one on show. */
  private async withPreview<T>(tool: () => Promise<T>): Promise<T> {
    await this.hooks.beforePreview?.()
    return tool()
  }
}
