import type { CostCurrency, ProviderId, ReasoningEffort } from './providers'

export interface AppIcon {
  /** Canonical, sanitized SVG image; safe to render as an image, never as host markup. */
  svg: string
  background: string
}

export interface CompiledIconPath {
  data: string
  fill: string
  stroke: string
  strokeWidth: number
  lineCap: 'butt' | 'round' | 'square'
  lineJoin: 'miter' | 'round' | 'bevel'
  fillRule: 'nonzero' | 'evenodd'
  opacity: number
  fillOpacity: number
  strokeOpacity: number
}

export interface CompiledAppIcon extends AppIcon {
  viewBox: [number, number, number, number]
  paths: CompiledIconPath[]
}

export interface AppInfo {
  id: string
  name: string
  /** The release icon, or the draft icon for an App that has never been published. */
  icon?: AppIcon
  /** Preinstalled system App: runnable like any App, but never uninstallable. */
  system?: boolean
  releaseSnapshotId?: string
  /** A draft build other than the release exists. */
  hasDraft?: boolean
  /** A development workspace exists. Independent of the installed release: uninstalling keeps the
   *  project, deleting the project keeps the release runnable. */
  hasWorkspace: boolean
  /** When the App was created. */
  createdAt: number
  /** When the current release was published; absent while the App is in development. */
  publishedAt?: number
  updatedAt: number
}

export interface Snapshot {
  id: string
  message: string
  createdAt: number
  buildId?: string
}

export interface StorageStatus {
  granted: boolean
  path: string
}

export interface Workspace {
  app: AppInfo
  files: Record<string, string>
}

export interface BuildArtifact {
  buildId: string
  js: string
  css: string
  icon?: CompiledAppIcon
}

export interface AgentConfig {
  provider: ProviderId
  apiKey: string
  baseUrl: string
  model: string
  reasoningEffort: ReasoningEffort
  /** Model context window in tokens; drives the usage-based compaction trigger (default 1M). */
  contextWindow?: number
  /** Compaction trigger as a percent of the context window (default 50). */
  compactionPercent?: number
  /** Max subagents running at once per parent session (1-6, default 3); extra tasks queue. */
  subagentConcurrency: number
}

export interface CompileResult {
  js: string
  css: string
  icon?: CompiledAppIcon
  diagnostics: string[]
}

/** Prompt blocks shown in the context breakdown sheet. */
export type ContextCategory = 'system' | 'tools' | 'plan' | 'dialogue' | 'calls' | 'results' | 'compaction' | 'attachments' | 'other'

export interface ContextSlice {
  id: ContextCategory
  tokens: number
}

/** Composition of one live prompt; parts are scaled to the provider's exact prompt token count. */
export interface ContextBreakdown {
  total: number
  parts: ContextSlice[]
}

/** Provider token usage of one assistant turn, summed over its model rounds. */
export interface TokenUsage {
  input: number
  output: number
  /** Prompt tokens served from the provider's cache. */
  cache: number
  /** Prompt tokens of the turn's final round: the live context size. */
  context?: number
  /** Estimated block composition of the turn's final prompt. */
  breakdown?: ContextBreakdown
  /** Model requests billed in this turn, including subagent rounds. */
  requests?: number
  /** Direct Search/Fetch API requests billed separately from model tokens. */
  webRequests?: number
  /** Estimated cost when all billed usage shares one currency, in `currency`. */
  cost?: number
  /** Currency of `cost`; absent on older records, where it is CNY. */
  currency?: CostCurrency
  /** Per-currency totals when providers/models with different currencies were mixed. */
  costs?: Partial<Record<CostCurrency, number>>
  /** True when some billed usage has no published price (e.g. an unpublished per-request fee). */
  costUnavailable?: boolean
  /** Model output speed in tokens/second: provider completion tokens over measured generation
   *  time accumulated across the turn's rounds (first output fragment to stream end). */
  outputRate?: number
  /** Live approximate streaming rate for an in-progress round; cleared once real usage arrives. */
  liveOutputRate?: number
}

export interface ChatMessage {
  id: string
  /** `work`: an App the home chat opened, shown as a card and never sent to the model. */
  role: 'user' | 'assistant' | 'status' | 'work'
  text: string
  /** Local UI preview; converted to the provider's attachment form before entering model context. */
  image?: string
  createdAt: number
  /** End-to-end generation time of an assistant reply, in milliseconds. */
  durationMs?: number
  /** Prompt/completion/cached tokens billed for the assistant turn. */
  usage?: TokenUsage
  /** The App of a `work` message. */
  appId?: string
  /** The run ended with this error text instead of a reply. */
  failed?: boolean
}

/** One step of an agent's persistent task plan. */
export interface TodoItem {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** Development instrumentation kept in memory; only the latest action reaches the Development App. */
export interface WorkStep {
  id: string
  at: number
  kind: 'round' | 'tool' | 'note'
  /** A subagent's step, run through the `delegate` tool. */
  subagent?: boolean
  /** A round's number within its run. */
  round?: number
  /** A round's reasoning, once the round ended; it streams into the page while the round runs. */
  reasoning?: string
  /** Text the model wrote before its tool calls; a remark in the process, not a reply. */
  note?: string
  /** A tool call's name and parsed arguments. */
  name?: string
  args?: Record<string, unknown>
  /** Set once the step ended. */
  doneAt?: number
  /** A tool call's outcome; `result` then holds its error or diagnostics. */
  ok?: boolean
  /** A tool call's result as JSON, cut to a few thousand characters. */
  result?: string
}

/** App-level UI session: what to restore on cold start. */
export interface SessionState {
  /** Unsent assistant composer text under conversations.ts's general key. */
  drafts: Record<string, string>
}

/** One finished App work task, kept for the Development task history. */
export interface TaskUsageRecord {
  id: string
  startedAt: number
  finishedAt: number
  input: number
  output: number
  cache: number
  requests: number
  webRequests?: number
  /** Single-currency total when all rounds shared one currency. */
  cost?: number
  currency?: CostCurrency
  /** Per-currency totals for mixed providers/models. */
  costs?: Partial<Record<CostCurrency, number>>
  /** Some billed usage had no published price (e.g. an unpublished per-request fee). */
  costUnavailable?: boolean
  /** Latest real prompt tokens of the parent development round (live context size). */
  context?: number
  /** Last valid model output speed in tokens/second measured for this task. */
  outputRate?: number
  failed?: boolean
}

/** Durable mailbox state of one App work session. */
export interface AppWorkState {
  /** Briefs waiting behind the active run. */
  queue: string[]
  /** Brief of a run interrupted by process death; re-queued on the next load. */
  active?: string
  /** The assistant-facing report of the latest finished or failed run. */
  report?: string
  /** Recent completed task usage records, oldest first. */
  tasks?: TaskUsageRecord[]
}
