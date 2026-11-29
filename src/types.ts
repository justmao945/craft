export interface Gift {
  id: string
  name: string
  /** Square work this Gift was installed from. */
  squareId?: string
  releaseSnapshotId?: string
  /** A draft build other than the release exists. */
  hasDraft?: boolean
  /** A development workspace exists. Independent of the installed release: uninstalling keeps the
   *  project, deleting the project keeps the release runnable. */
  hasWorkspace: boolean
  /** When the Gift was created. */
  createdAt: number
  /** When the current release was published; absent while the Gift is in development. */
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
  /** An image the user attached, as a data URL; also sent to the model as an image_url part. */
  image?: string
  createdAt: number
  /** End-to-end generation time of an assistant reply, in milliseconds. */
  durationMs?: number
  /** The Gift of a `work` message. */
  giftId?: string
}

/** App-level UI session: what to restore on cold start. */
export interface SessionState {
  /** Key of the conversation that was on screen: a Gift id, or a key of conversations.ts. */
  conversation?: string
  /** Unsent composer text, keyed by conversation: a Gift id, or a key of conversations.ts. */
  drafts: Record<string, string>
  /** Gift id → when it was first opened. Set once, so the recent works keep their order. */
  opened?: Record<string, number>
  /** Works the user keeps in quick access, in the order they were added: Gift ids. */
  pinned?: string[]
}
