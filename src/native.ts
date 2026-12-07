import { registerPlugin } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'
import type { AgentConfig, ChatMessage, Gift, SessionState, Snapshot, StorageStatus, TodoItem, Workspace } from './types'

export type ScheduleKind = 'reminder' | 'agent'
export type ScheduleUnit = '' | 'hours' | 'days' | 'months'

export interface ScheduledTask {
  id: string
  title: string
  brief: string
  kind: ScheduleKind
  runAt: number
  nextRunAt: number
  intervalMinutes: number
  intervalValue: number
  intervalUnit: ScheduleUnit
  enabled: boolean
  status: 'scheduled' | 'completed' | 'failed'
  createdAt: number
  lastRunAt: number
  lastResult: string
  lastError: string
}

export interface ConversationEventInput {
  id: string
  createdAt: number
  ui?: ChatMessage
  /** JSON-encoded ModelMessage[]; grouped events preserve exact provider order. */
  model?: string
  memory?: { role: string; text: string; terms: string[] }
}

export interface ConversationPage {
  messages: ChatMessage[]
  hasOlder: boolean
  firstSeq?: number
}

export interface MemorySearchHit {
  kind: 'event' | 'note'
  id: string
  seq?: number
  role: string
  text: string
  score: number
}

export interface MemoryEvent {
  seq: number
  id: string
  role: string
  model?: string
  ui?: ChatMessage
}

export interface MemoryNote {
  id: string
  text: string
}

export interface CraftStorePlugin {
  getStorageStatus(): Promise<StorageStatus>
  requestStorageAccess(): Promise<{ ok: boolean }>
  listGifts(): Promise<{ gifts: Gift[] }>
  createGift(options: { name: string }): Promise<{ gift: Gift }>
  uninstallGift(options: { giftId: string }): Promise<{ ok: boolean }>
  deleteWorkspace(options: { giftId: string }): Promise<{ ok: boolean }>
  restoreSquareWorkspace(options: { giftId: string; message: string }): Promise<{ gift: Gift }>
  getWorkspace(options: { giftId: string }): Promise<Workspace>
  listFiles(options: { giftId: string }): Promise<{ files: string[] }>
  readFile(options: { giftId: string; path: string }): Promise<{ content: string }>
  writeFile(options: { giftId: string; path: string; content: string }): Promise<{ ok: boolean }>
  createSnapshot(options: { giftId: string; message: string }): Promise<{ snapshot: Snapshot }>
  listSnapshots(options: { giftId: string }): Promise<{ snapshots: Snapshot[] }>
  saveBuild(options: { giftId: string; snapshotId?: string; js: string; css: string; draft: boolean }): Promise<{ buildId: string }>
  publish(options: { giftId: string; snapshotId: string }): Promise<{ gift: Gift }>
  rollback(options: { giftId: string; snapshotId: string }): Promise<{ gift: Gift; snapshot: Snapshot }>
  installSquareWork(options: { squareId: string; name: string; files: Record<string, string>; js: string; css: string; message: string }): Promise<{ gift: Gift }>
  appendConversationEvent(options: ConversationEventInput): Promise<{ seq: number }>
  getConversationPage(options: { beforeSeq?: number; limit: number }): Promise<ConversationPage>
  getModelContext(options: Record<string, never>): Promise<{ snapshot: string; lastSeq: number; tail: string[] }>
  saveModelContext(options: { lastSeq: number; jsonl: string }): Promise<{ ok: boolean }>
  getGiftModelContext(options: { giftId: string }): Promise<{ jsonl: string }>
  saveGiftModelContext(options: { giftId: string; jsonl: string }): Promise<{ ok: boolean }>
  listGeneralFiles(): Promise<{ files: string[] }>
  readGeneralFile(options: { path: string }): Promise<{ content: string }>
  writeGeneralFile(options: { path: string; content: string }): Promise<{ ok: boolean }>
  searchGeneralMemory(options: { terms: string[]; limit: number }): Promise<{ results: MemorySearchHit[] }>
  readGeneralMemory(options: { seq: number; limit: number }): Promise<{ events: MemoryEvent[] }>
  readTodo(options: { key: string }): Promise<{ items: TodoItem[] }>
  writeTodo(options: { key: string; items: TodoItem[] }): Promise<{ items: TodoItem[] }>
  writeGeneralMemory(options: { id?: string; text: string; terms: string[] }): Promise<{ note: MemoryNote; updated: boolean }>
  listGeneralMemoryNotes(): Promise<{ notes: MemoryNote[] }>
  removeGeneralMemory(options: { id: string }): Promise<{ ok: boolean }>
  getSession(): Promise<{ json: string }>
  saveSession(options: { json: string }): Promise<{ ok: boolean }>
  setAgentConfig(options: AgentConfig): Promise<{ ok: boolean }>
  getAppSetting(options: { key: string }): Promise<{ value?: string }>
  setAppSetting(options: { key: string; value: string }): Promise<{ ok: boolean }>
  syncSourceRepo(): Promise<{ status: string }>
  pushSourceRepo(options: Record<string, never>): Promise<{ status: string }>
  pullSourceRepo(options: Record<string, never>): Promise<{ status: string }>
  startGitHubAuth(): Promise<{ session: string }>
  pollGitHubAuth(): Promise<{ result: string }>
  cancelGitHubAuth(options: Record<string, never>): Promise<{ ok: boolean }>
  getGitHubAuthStatus(): Promise<{ status: string }>
  listGitHubRepositories(): Promise<{ repositories: string }>
  selectGitHubRepository(options: { repository: string }): Promise<{ status: string }>
  disconnectGitHub(options: Record<string, never>): Promise<{ ok: boolean }>
  getSourceRepoStatus(): Promise<{ status: string }>
  getSourceRepoConflicts(): Promise<{ status: string }>
  abortSourceRepoMerge(): Promise<{ status: string }>
  resolveSourceRepoMerge(options: { files: Record<string, string | null>; message: string }): Promise<{ status: string }>
  getSourceRepoGiftChanged(options: { giftId: string; since?: string }): Promise<{ changed: boolean }>
  readSourceRepoFile(options: { path: string }): Promise<{ content: string }>
  getSourceRepoFiles(options: { directory: string }): Promise<{ files: string }>
  getAgentConfig(): Promise<AgentConfig>
  createScheduledTask(options: { title: string; brief: string; kind: ScheduleKind; runAt: number; intervalValue: number; intervalUnit: ScheduleUnit }): Promise<{ task: string }>
  listScheduledTasks(): Promise<{ tasks: string }>
  cancelScheduledTask(options: { id: string }): Promise<{ ok: boolean }>
}

export interface CraftForegroundPlugin {
  /** Keeps the process and its model work running in the background while `active`: a foreground
   *  service with its notification, released once nothing works any more. `text` is its first line;
   *  `done` words the result notification posted when the work ends while the user is away. */
  setActive(options: { active: boolean; text?: string; done?: string }): Promise<void>
  /** A step the page reports while work runs: the notification shows it with a fresh time. */
  update(options: { text?: string }): Promise<void>
  /** The user pressed Stop on the notification. */
  addListener(eventName: 'agentStop', listenerFunc: () => void): Promise<PluginListenerHandle>
}

export interface PreviewScreenshot {
  dataUrl: string
}

export interface Inspection {
  tree: string
  title: string
  url: string
}

export interface CraftPreviewPlugin {
  openDraft(options: { giftId: string; title: string; background?: boolean }): Promise<{ ok: boolean }>
  openRelease(options: { giftId: string; title: string; background?: boolean }): Promise<{ ok: boolean }>
  closePreview(options?: Record<string, never>): Promise<{ ok: boolean }>
  closeBackgroundPreview(options?: Record<string, never>): Promise<{ ok: boolean }>
  screenshot(options?: Record<string, never>): Promise<PreviewScreenshot>
  inspect(options?: Record<string, never>): Promise<Inspection>
  click(options: { testId?: string; text?: string; x?: number; y?: number }): Promise<{ ok: boolean }>
  input(options: { testId?: string; label?: string; value: string }): Promise<{ ok: boolean }>
  logs(options?: Record<string, never>): Promise<{ logs: string[] }>
}

/** The two native plugins. */
export const bridge = {
  store: registerPlugin<CraftStorePlugin>('CraftStore'),
  preview: registerPlugin<CraftPreviewPlugin>('CraftPreview'),
  foreground: registerPlugin<CraftForegroundPlugin>('CraftForeground'),
}

/** The page's hold on background execution; see CraftForegroundPlugin. */
export const foreground = {
  setActive(active: boolean, text: string, done?: string): Promise<void> {
    return bridge.foreground.setActive({ active, text, done })
  },
  /** The live step of the working notification; ignored while no service runs. */
  update(text: string): Promise<void> {
    return bridge.foreground.update({ text })
  },
  /** The user pressed Stop on the notification: every agent stops. */
  onStop(handler: () => void): Promise<PluginListenerHandle> {
    return bridge.foreground.addListener('agentStop', handler)
  },
}

/** State of the one shared source repository (Documents/Craft/gifts). */
export interface SourceRepoStatus {
  initialized: boolean
  head?: string
  upstream?: string
  origin?: string
  dirty: boolean
  changes: string[]
  conflicts: string[]
  merging: boolean
  ahead: number
  behind: number
  /** Present after sync: cloned / updated / up-to-date / dirty / conflicted / diverged / aborted. */
  sync?: string
}

export interface SourceRepoConflict {
  path: string
  base: string | null
  local: string | null
  upstream: string | null
}

/** The one big source repo: every Gift's sources, cloned from upstream and linked to the user's repository. */
export const sourceRepo = {
  async sync(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.syncSourceRepo()).status) as SourceRepoStatus
  },
  async status(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.getSourceRepoStatus()).status) as SourceRepoStatus
  },
  async conflicts(): Promise<SourceRepoConflict[]> {
    const result = JSON.parse((await bridge.store.getSourceRepoConflicts()).status) as { conflicts: SourceRepoConflict[] }
    return result.conflicts
  },
  async abort(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.abortSourceRepoMerge()).status) as SourceRepoStatus
  },
  async resolve(files: Record<string, string | null>, message: string): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.resolveSourceRepoMerge({ files, message })).status) as SourceRepoStatus
  },
  async giftChanged(giftId: string, since?: string): Promise<boolean> {
    return (await bridge.store.getSourceRepoGiftChanged({ giftId, since })).changed
  },
  async readFile(path: string): Promise<string> {
    return (await bridge.store.readSourceRepoFile({ path })).content
  },
  async files(directory: string): Promise<Record<string, string>> {
    return JSON.parse((await bridge.store.getSourceRepoFiles({ directory })).files) as Record<string, string>
  },
}

export interface GitHubAuthSession {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
  interval: number
}

export interface GitHubStatus {
  connected: boolean
  login?: string
  avatarUrl?: string
  repository?: string
  branch?: string
}

export interface GitHubRepository {
  fullName: string
  url: string
  private: boolean
  defaultBranch: string
  selected: boolean
}

export interface GitHubPollResult extends Partial<GitHubStatus> {
  status?: 'authorization_pending' | 'slow_down'
}

/** GitHub App device flow. Token exchange, refresh and git authentication stay in Android. */
export const gitHub = {
  async start(): Promise<GitHubAuthSession> {
    return JSON.parse((await bridge.store.startGitHubAuth()).session) as GitHubAuthSession
  },
  async poll(): Promise<GitHubPollResult> {
    return JSON.parse((await bridge.store.pollGitHubAuth()).result) as GitHubPollResult
  },
  async cancel(): Promise<void> {
    await bridge.store.cancelGitHubAuth({})
  },
  async status(): Promise<GitHubStatus> {
    return JSON.parse((await bridge.store.getGitHubAuthStatus()).status) as GitHubStatus
  },
  async repositories(): Promise<GitHubRepository[]> {
    return JSON.parse((await bridge.store.listGitHubRepositories()).repositories) as GitHubRepository[]
  },
  async select(repository: string): Promise<GitHubStatus> {
    return JSON.parse((await bridge.store.selectGitHubRepository({ repository })).status) as GitHubStatus
  },
  async disconnect(): Promise<void> {
    await bridge.store.disconnectGitHub({})
  },
  async pull(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.pullSourceRepo({})).status) as SourceRepoStatus
  },
  async push(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.pushSourceRepo({})).status) as SourceRepoStatus
  },
}

/** Persistent Android schedules; exact alarms fire reminders directly and enqueue expedited agent
 *  work, while craft.db owns user-visible results (see ScheduleAlarms/CraftScheduler). */
export const schedules = {
  async create(options: { title: string; brief: string; kind: ScheduleKind; runAt: number; intervalValue: number; intervalUnit: ScheduleUnit }): Promise<ScheduledTask> {
    return JSON.parse((await bridge.store.createScheduledTask(options)).task) as ScheduledTask
  },
  async list(): Promise<{ now: number; tasks: ScheduledTask[] }> {
    return { now: Date.now(), tasks: JSON.parse((await bridge.store.listScheduledTasks()).tasks) as ScheduledTask[] }
  },
  async cancel(id: string): Promise<void> {
    await bridge.store.cancelScheduledTask({ id })
  },
}

/** Small JSON app settings in craft.db (persona now, proactive behavior config next). */
export const appSettings = {
  async get<T>(key: string, fallback: T): Promise<T> {
    const { value } = await bridge.store.getAppSetting({ key })
    return value ? JSON.parse(value) as T : fallback
  },
  async set(key: string, value: unknown): Promise<void> {
    await bridge.store.setAppSetting({ key, value: JSON.stringify(value) })
  },
}

/** gift.json of a new Gift workspace: entry and permissions the runtime relies on. */
export function giftManifest(gift: Gift): string {
  return JSON.stringify({ id: gift.id, name: gift.name, runtimeVersion: 1, entry: 'main.tsx', permissions: ['storage'] }, null, 2)
}

/** DeepSeek is the only provider: the endpoint, model and context window are fixed; the compaction
 * trigger and the reasoning effort are the model settings. */
export const DEEPSEEK_API_ORIGIN = 'https://api.deepseek.com'
export const DEEPSEEK_BASE_URL = `${DEEPSEEK_API_ORIGIN}/chat/completions`
export const DEEPSEEK_MODEL = 'deepseek-flash'
export const DEEPSEEK_CONTEXT_WINDOW = 1_000_000
/** Default compaction trigger as a percent of the fixed window (300k tokens). */
export const COMPACTION_PERCENT = 30

/** The saved trigger when it is in range, else the default. */
function normalizeCompactionPercent(percent: number | undefined): number {
  return percent && percent > 0 && percent <= 100 ? percent : COMPACTION_PERCENT
}

/** DeepSeek compatibility aliases: minimal->low, medium/xhigh->high. */
function normalizeEffort(effort: string): AgentConfig['reasoningEffort'] {
  if (effort === 'none' || effort === 'low' || effort === 'high' || effort === 'max') return effort
  if (effort === 'minimal') return 'low'
  return 'high'
}

function assertPath(path: string): void {
  if (!path || path.startsWith('/') || path.split('/').includes('..')) throw new Error('Invalid workspace path')
}

/** Android-native Gift storage; every method rejects on native errors. */
export const giftStore = {
  async getStorageStatus(): Promise<StorageStatus> {
    return bridge.store.getStorageStatus()
  },

  async requestStorageAccess(): Promise<void> {
    await bridge.store.requestStorageAccess()
  },

  async listGifts(): Promise<Gift[]> {
    return (await bridge.store.listGifts()).gifts
  },

  async createGift(name: string): Promise<Gift> {
    return (await bridge.store.createGift({ name })).gift
  },

  /** Creates a Gift from a Square work: its sources, a release build and the first published snapshot. */
  async installSquareWork(work: { squareId: string; name: string; files: Record<string, string>; js: string; css: string; message: string }): Promise<Gift> {
    return (await bridge.store.installSquareWork(work)).gift
  },

  /** Uninstalls the release only; the development workspace survives and can be republished. */
  async uninstallGift(giftId: string): Promise<void> {
    await bridge.store.uninstallGift({ giftId })
  },

  /** Deletes the development project only; an installed release keeps running without its sources. */
  async deleteWorkspace(giftId: string): Promise<void> {
    await bridge.store.deleteWorkspace({ giftId })
  },

  /** Recreates a Square Gift's deleted sources from upstream history; the release is untouched. */
  async restoreSquareWorkspace(giftId: string, message: string): Promise<Gift> {
    return (await bridge.store.restoreSquareWorkspace({ giftId, message })).gift
  },

  async getWorkspace(giftId: string): Promise<Workspace> {
    return bridge.store.getWorkspace({ giftId })
  },

  async listFiles(giftId: string): Promise<string[]> {
    return (await bridge.store.listFiles({ giftId })).files
  },

  async readFile(giftId: string, path: string): Promise<string> {
    assertPath(path)
    return (await bridge.store.readFile({ giftId, path })).content
  },

  async writeFile(giftId: string, path: string, content: string): Promise<void> {
    assertPath(path)
    await bridge.store.writeFile({ giftId, path, content })
  },

  /** Commits the whole workspace to its git repo; snapshot id is the commit hash. */
  async createSnapshot(giftId: string, message: string): Promise<Snapshot> {
    return (await bridge.store.createSnapshot({ giftId, message })).snapshot
  },

  async listSnapshots(giftId: string): Promise<Snapshot[]> {
    return (await bridge.store.listSnapshots({ giftId })).snapshots
  },

  async saveBuild(giftId: string, snapshotId: string | undefined, js: string, css: string, draft: boolean): Promise<string> {
    return (await bridge.store.saveBuild({ giftId, snapshotId, js, css, draft })).buildId
  },

  async publish(giftId: string, snapshotId: string): Promise<Gift> {
    return (await bridge.store.publish({ giftId, snapshotId })).gift
  },

  async rollback(giftId: string, snapshotId: string): Promise<void> {
    await bridge.store.rollback({ giftId, snapshotId })
  },
  async getModelContext(giftId: string): Promise<string> {
    return (await bridge.store.getGiftModelContext({ giftId })).jsonl
  },

  async saveModelContext(giftId: string, jsonl: string): Promise<void> {
    await bridge.store.saveGiftModelContext({ giftId, jsonl })
  },

  async getSession(): Promise<SessionState> {
    const { json } = await bridge.store.getSession()
    if (!json) return { drafts: {} }
    const session = JSON.parse(json) as SessionState
    return { ...session, drafts: session.drafts ?? {} }
  },

  async saveSession(session: SessionState): Promise<void> {
    await bridge.store.saveSession({ json: JSON.stringify(session) })
  },

  async getAgentConfig(): Promise<AgentConfig> {
    const config = await bridge.store.getAgentConfig()
    // Only the key and the thinking level are user choices; everything else follows DeepSeek.
    return {
      apiKey: config.apiKey ?? '',
      reasoningEffort: normalizeEffort(config.reasoningEffort),
      baseUrl: DEEPSEEK_BASE_URL,
      model: DEEPSEEK_MODEL,
      contextWindow: DEEPSEEK_CONTEXT_WINDOW,
      compactionPercent: normalizeCompactionPercent(config.compactionPercent),
    }
  },

  async setAgentConfig(config: AgentConfig): Promise<void> {
    await bridge.store.setAgentConfig({ ...config, compactionPercent: normalizeCompactionPercent(config.compactionPercent) })
  },
}

/** Persistent general conversation and its fixed, project-independent workspace. */
export const generalStore = {
  async listFiles(): Promise<string[]> {
    return (await bridge.store.listGeneralFiles()).files
  },

  async readFile(path: string): Promise<string> {
    assertPath(path)
    return (await bridge.store.readGeneralFile({ path })).content
  },

  async writeFile(path: string, content: string): Promise<void> {
    assertPath(path)
    await bridge.store.writeGeneralFile({ path, content })
  },

  async appendEvent(input: ConversationEventInput): Promise<number> {
    return (await bridge.store.appendConversationEvent(input)).seq
  },

  async page(beforeSeq?: number, limit = 50): Promise<ConversationPage> {
    return bridge.store.getConversationPage({ beforeSeq, limit })
  },

  async getModelContext(): Promise<{ snapshot: string; lastSeq: number; tail: string[] }> {
    return bridge.store.getModelContext({})
  },

  async saveModelContext(lastSeq: number, jsonl: string): Promise<void> {
    await bridge.store.saveModelContext({ lastSeq, jsonl })
  },

  async searchMemory(terms: string[], limit: number): Promise<MemorySearchHit[]> {
    return (await bridge.store.searchGeneralMemory({ terms, limit })).results
  },

  async readMemory(seq: number, limit: number): Promise<MemoryEvent[]> {
    return (await bridge.store.readGeneralMemory({ seq, limit })).events
  },

  async writeMemory(text: string, terms: string[], id?: string): Promise<{ note: MemoryNote; updated: boolean }> {
    return bridge.store.writeGeneralMemory({ id, text, terms })
  },

  async listMemoryNotes(): Promise<MemoryNote[]> {
    return (await bridge.store.listGeneralMemoryNotes()).notes
  },

  async removeMemory(id: string): Promise<boolean> {
    return (await bridge.store.removeGeneralMemory({ id })).ok
  },
}

export const preview = {
  async openDraft(giftId: string, title: string, background = false): Promise<void> {
    await bridge.preview.openDraft({ giftId, title, background })
    if (!background) window.dispatchEvent(new Event('craft:preview-open'))
  },
  async openRelease(giftId: string, title: string, background = false): Promise<void> {
    await bridge.preview.openRelease({ giftId, title, background })
    if (!background) window.dispatchEvent(new Event('craft:preview-open'))
  },
  async closePreview(): Promise<void> {
    await bridge.preview.closePreview({})
  },
  async closeBackground(): Promise<void> {
    await bridge.preview.closeBackgroundPreview({})
  },
  async screenshot(): Promise<string> {
    return (await bridge.preview.screenshot({})).dataUrl
  },
  async inspect(): Promise<Inspection> {
    return bridge.preview.inspect({})
  },
  async click(options: { testId?: string; text?: string; x?: number; y?: number }): Promise<void> {
    await bridge.preview.click(options)
  },
  async input(options: { testId?: string; label?: string; value: string }): Promise<void> {
    await bridge.preview.input(options)
  },
  async logs(): Promise<string[]> {
    return (await bridge.preview.logs({})).logs
  },
}
