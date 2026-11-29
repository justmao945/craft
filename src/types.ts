export interface Gift {
  id: string
  name: string
  /** Square work this Gift was installed from. */
  squareId?: string
  releaseSnapshotId?: string
  /** A draft build other than the release exists. */
  hasDraft?: boolean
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
  gift: Gift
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
  /** Compaction trigger as a percent of the context window (default 30). */
  compactionPercent?: number
}

export interface CompileResult {
  js: string
  css: string
  diagnostics: string[]
}

export interface ChatMessage {
  id: string
  /** `work`: a Gift the home chat opened, shown as a card and never sent to the model. */
  role: 'user' | 'assistant' | 'status' | 'work'
  text: string
  createdAt: number
  /** The Gift of a `work` message. */
  giftId?: string
}

/** App-level UI session: what to restore on cold start. */
export interface SessionState {
  /** Key of the conversation that was on screen: a Gift id, or a key of conversations.ts. */
  conversation?: string
  /** Unsent composer text, keyed by conversation: a Gift id, or a key of conversations.ts. */
  drafts: Record<string, string>
  /** Gift id → when its build was last opened; orders the pinned strip and the drawer. */
  opened?: Record<string, number>
}
