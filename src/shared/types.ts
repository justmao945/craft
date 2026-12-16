export interface AppInfo {
  id: string
  name: string
  /** App Store work this App was installed from. */
  storeId?: string
  /** Built-in system App: movable and runnable like any App, but never uninstallable. */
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
}

export interface AgentConfig {
  apiKey: string
  baseUrl: string
  model: string
  reasoningEffort: 'none' | 'low' | 'high' | 'max'
  /** Model context window in tokens; drives the usage-based compaction trigger (default 1M, DeepSeek Flash). */
  contextWindow?: number
  /** Compaction trigger as a percent of the context window (default 50). */
  compactionPercent?: number
}

export interface CompileResult {
  js: string
  css: string
  diagnostics: string[]
}

/** Provider token usage of one assistant turn, summed over its model rounds. */
export interface TokenUsage {
  input: number
  output: number
  /** Prompt tokens served from the provider's cache. */
  cache: number
  /** Prompt tokens of the turn's final round: the live context size. */
  context?: number
}

export interface ChatMessage {
  id: string
  /** `work`: an App the home chat opened, shown as a card and never sent to the model. */
  role: 'user' | 'assistant' | 'status' | 'work'
  text: string
  /** Local UI preview; uploaded to DeepSeek Files API before entering model context. */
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

/** One step of an App work session's development process, shown in its progress page: a model
 *  round, a tool call, or text the model wrote on its way to tool calls. Kept in memory only. */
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
