import { registerPlugin } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'
import type { AgentConfig, AppWorkState, ChatMessage, AppInfo, CompiledAppIcon, SessionState, Snapshot, StorageStatus, TaskUsageRecord, TodoItem, Workspace } from '../shared/types'
import type { ScheduleKind, ScheduleTask, ScheduleUnit } from '../shared/schedules'
import { normalizeModelSettings, resolveAgentConfig } from '../shared/providers'
import type { CostCurrency, ModelPurpose } from '../shared/providers'
import { sanitizeOutputRate } from '../shared/outputRate'

/** The raw model-settings record as native storage returns it; endpoints, wire models and
 *  context windows are resolved from the allowlist catalog here, never from stored payload. */
interface StoredAgentConfig {
  routes?: unknown
  apiKeys?: unknown
  /** Legacy global thinking effort kept for migrating old stored settings. */
  reasoningEffort?: unknown
  compactionPercent?: unknown
  subagentConcurrency?: unknown
  /** Legacy single-provider fields kept for reading old native installs. */
  provider?: unknown
  apiKey?: unknown
}

/** What decides whether a task fires on time and is seen. */
export interface ScheduleHealth {
  exactAlarms: boolean
  notifications: boolean
  /** A maker whose phones keep an alarm from starting an app not allowed to start itself; empty elsewhere. */
  vendor: '' | 'vivo'
  /** Whether an alarm has started Craft itself: proven, not yet, or the newest run shows its alarm never arrived. */
  background: 'verified' | 'unverified' | 'failed'
}

/** One started run against the time it was due. */
export interface ScheduleRun {
  title: string
  kind: ScheduleKind
  scheduledAt: number
  startedAt: number
  lateMs: number
  /** `alarm` fired on time; `fallback` and `startup` ran because no alarm started the run. */
  source: 'alarm' | 'fallback' | 'startup'
  /** The process was young enough to have been started for this run. */
  cold: boolean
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
  listApps(): Promise<{ apps: AppInfo[] }>
  createApp(options: { name: string }): Promise<{ app: AppInfo }>
  uninstallApp(options: { appId: string }): Promise<{ ok: boolean }>
  deleteWorkspace(options: { appId: string }): Promise<{ ok: boolean }>
  getWorkspace(options: { appId: string }): Promise<Workspace>
  listFiles(options: { appId: string }): Promise<{ files: string[] }>
  readFile(options: { appId: string; path: string }): Promise<{ content: string }>
  writeFile(options: { appId: string; path: string; content: string }): Promise<{ ok: boolean }>
  createSnapshot(options: { appId: string; message: string }): Promise<{ snapshot: Snapshot }>
  listSnapshots(options: { appId: string }): Promise<{ snapshots: Snapshot[] }>
  saveBuild(options: { appId: string; snapshotId?: string; js: string; css: string; draft: boolean; icon?: string }): Promise<{ buildId: string }>
  publish(options: { appId: string; snapshotId: string }): Promise<{ app: AppInfo }>
  rollback(options: { appId: string; snapshotId: string }): Promise<{ app: AppInfo; snapshot: Snapshot }>
  appendConversationEvent(options: ConversationEventInput): Promise<{ seq: number }>
  getConversationPage(options: { beforeSeq?: number; limit: number }): Promise<ConversationPage>
  getModelContext(options: Record<string, never>): Promise<{ snapshot: string; lastSeq: number; tail: string[] }>
  saveModelContext(options: { lastSeq: number; jsonl: string }): Promise<{ ok: boolean }>
  getAppModelContext(options: { appId: string }): Promise<{ jsonl: string }>
  saveAppModelContext(options: { appId: string; jsonl: string }): Promise<{ ok: boolean }>
  getWorkState(options: { appId: string }): Promise<{ json: string }>
  saveWorkState(options: { appId: string; json: string }): Promise<{ ok: boolean }>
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
  getAppSetting(options: { key: string }): Promise<{ value?: string }>
  setAppSetting(options: { key: string; value: string }): Promise<{ ok: boolean }>
  getAgentConfig(): Promise<StoredAgentConfig>
  setAgentDefinitionsSnapshot(options: { json: string }): Promise<{ ok: boolean }>
  setDevelopmentSnapshot(options: { json: string }): Promise<{ ok: boolean }>
  createScheduledTask(options: { title: string; brief: string; kind: ScheduleKind; runAt: number; intervalValue: number; intervalUnit: ScheduleUnit }): Promise<{ task: string; health: string }>
  listScheduledTasks(): Promise<{ tasks: string; health: string; recent: string }>
  cancelScheduledTask(options: { id: string }): Promise<{ ok: boolean }>
}

export interface CraftForegroundPlugin {
  /** Keeps the process and its model work running in the background while `active`: a foreground
   *  service with a fixed Running notification, released once nothing works any more. `done` words
   *  the result notification posted when the work ends while the user is away. */
  setActive(options: { active: boolean; done?: string }): Promise<void>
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
  openDraft(options: { appId: string; title: string; background?: boolean; taskId?: string }): Promise<{ ok: boolean }>
  openRelease(options: { appId: string; title: string; background?: boolean; taskId?: string }): Promise<{ ok: boolean }>
  closePreview(options?: Record<string, never>): Promise<{ ok: boolean }>
  /** Only the requesting App's off-screen preview; agent probes never touch the user's visible page. */
  closeBackgroundPreview(options: { appId: string }): Promise<{ ok: boolean }>
  screenshot(options: { appId: string }): Promise<PreviewScreenshot>
  inspect(options: { appId: string }): Promise<Inspection>
  click(options: { appId: string; testId?: string; text?: string; x?: number; y?: number }): Promise<{ ok: boolean }>
  input(options: { appId: string; testId?: string; label?: string; value: string }): Promise<{ ok: boolean }>
  logs(options: { appId: string }): Promise<{ logs: string[] }>
  /** Native main-thread delay so a batched UI action can render before the next probe. */
  settle(options: { ms: number }): Promise<void>
}

/** The page's half of the launch handshake: `ready` releases the native launch splash over the restored chat. */
export interface CraftLaunchPlugin {
  ready(): Promise<void>
}

/** The native host plugins. */
export const bridge = {
  store: registerPlugin<CraftStorePlugin>('CraftStore'),
  preview: registerPlugin<CraftPreviewPlugin>('CraftPreview'),
  foreground: registerPlugin<CraftForegroundPlugin>('CraftForeground'),
  launch: registerPlugin<CraftLaunchPlugin>('CraftLaunch'),
}

/** Reports that the restored chat has drawn; MainActivity fades the launch splash out over it. */
export const launch = {
  ready(): Promise<void> {
    return bridge.launch.ready()
  },
}

/** The page's hold on background execution; see CraftForegroundPlugin. */
export const foreground = {
  setActive(active: boolean, done?: string): Promise<void> {
    return bridge.foreground.setActive({ active, done })
  },
  /** The user pressed Stop on the notification: every agent stops. */
  onStop(handler: () => void): Promise<PluginListenerHandle> {
    return bridge.foreground.addListener('agentStop', handler)
  },
}

/** Persistent Android schedules; exact alarms fire reminders directly and enqueue expedited agent
 *  work, while craft.db owns user-visible results (see ScheduleAlarms/CraftScheduler). */
export const schedules = {
  async create(options: { title: string; brief: string; kind: ScheduleKind; runAt: number; intervalValue: number; intervalUnit: ScheduleUnit }): Promise<{ task: ScheduleTask; health: ScheduleHealth }> {
    const created = await bridge.store.createScheduledTask(options)
    return { task: JSON.parse(created.task) as ScheduleTask, health: JSON.parse(created.health) as ScheduleHealth }
  },
  async list(): Promise<{ now: number; tasks: ScheduleTask[]; health: ScheduleHealth; recent: ScheduleRun[] }> {
    const listed = await bridge.store.listScheduledTasks()
    return {
      now: Date.now(),
      tasks: JSON.parse(listed.tasks) as ScheduleTask[],
      health: JSON.parse(listed.health) as ScheduleHealth,
      recent: JSON.parse(listed.recent) as ScheduleRun[],
    }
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

/** Process-memory feed for the preinstalled Development App; no conversation history is copied. */
export const developmentFeed = {
  async publish(snapshot: unknown): Promise<void> {
    await bridge.store.setDevelopmentSnapshot({ json: JSON.stringify(snapshot) })
  },
}

/** Read-only prompt/tool definitions the manifest-gated Settings capability exposes to Settings. */
export const agentDefinitionsFeed = {
  async publish(snapshot: unknown): Promise<void> {
    await bridge.store.setAgentDefinitionsSnapshot({ json: JSON.stringify(snapshot) })
  },
}

/** app.json of a new App workspace: entry and permissions the runtime relies on. */
export function appManifest(app: AppInfo): string {
  return JSON.stringify({ id: app.id, name: app.name, runtimeVersion: 1, entry: 'main.tsx', permissions: ['storage'] }, null, 2)
}

function assertPath(path: string): void {
  if (!path || path.startsWith('/') || path.split('/').includes('..')) throw new Error('Invalid workspace path')
}

/** Android-native App storage; every method rejects on native errors. */
export const appStore = {
  async getStorageStatus(): Promise<StorageStatus> {
    return bridge.store.getStorageStatus()
  },

  async requestStorageAccess(): Promise<void> {
    await bridge.store.requestStorageAccess()
  },

  async listApps(): Promise<AppInfo[]> {
    return (await bridge.store.listApps()).apps
  },

  async createApp(name: string): Promise<AppInfo> {
    return (await bridge.store.createApp({ name })).app
  },

  /** Uninstalls the release only; the development workspace survives and can be republished. */
  async uninstallApp(appId: string): Promise<void> {
    await bridge.store.uninstallApp({ appId })
  },

  /** Deletes the development project only; an installed release keeps running without its sources. */
  async deleteWorkspace(appId: string): Promise<void> {
    await bridge.store.deleteWorkspace({ appId })
  },

  async getWorkspace(appId: string): Promise<Workspace> {
    return bridge.store.getWorkspace({ appId })
  },

  async listFiles(appId: string): Promise<string[]> {
    return (await bridge.store.listFiles({ appId })).files
  },

  async readFile(appId: string, path: string): Promise<string> {
    assertPath(path)
    return (await bridge.store.readFile({ appId, path })).content
  },

  async writeFile(appId: string, path: string, content: string): Promise<void> {
    assertPath(path)
    await bridge.store.writeFile({ appId, path, content })
  },

  /** Copies the whole workspace into a new source snapshot. */
  async createSnapshot(appId: string, message: string): Promise<Snapshot> {
    return (await bridge.store.createSnapshot({ appId, message })).snapshot
  },

  async listSnapshots(appId: string): Promise<Snapshot[]> {
    return (await bridge.store.listSnapshots({ appId })).snapshots
  },

  async saveBuild(appId: string, snapshotId: string | undefined, js: string, css: string, draft: boolean, icon?: CompiledAppIcon): Promise<string> {
    return (await bridge.store.saveBuild({ appId, snapshotId, js, css, draft, icon: icon ? JSON.stringify(icon) : undefined })).buildId
  },

  async publish(appId: string, snapshotId: string): Promise<AppInfo> {
    return (await bridge.store.publish({ appId, snapshotId })).app
  },

  async rollback(appId: string, snapshotId: string): Promise<void> {
    await bridge.store.rollback({ appId, snapshotId })
  },
  async getModelContext(appId: string): Promise<string> {
    return (await bridge.store.getAppModelContext({ appId })).jsonl
  },

  async saveModelContext(appId: string, jsonl: string): Promise<void> {
    await bridge.store.saveAppModelContext({ appId, jsonl })
  },

  /** Durable App work mailbox: waiting briefs, the interrupted brief, and the latest report. */
  async getWorkState(appId: string): Promise<AppWorkState> {
    const { json } = await bridge.store.getWorkState({ appId })
    if (!json) return { queue: [] }
    try {
      const parsed = JSON.parse(json) as Partial<AppWorkState>
      const queue = Array.isArray(parsed.queue) ? parsed.queue.filter((item): item is string => typeof item === 'string') : []
      const tasks = Array.isArray(parsed.tasks) ? parsed.tasks.flatMap((item): TaskUsageRecord[] => {
        if (!item || typeof item !== 'object') return []
        const raw = item as Partial<TaskUsageRecord>
        if (typeof raw.id !== 'string' || !raw.id) return []
        const numbers = [raw.startedAt, raw.finishedAt, raw.input, raw.output, raw.cache, raw.requests]
        if (numbers.some((value) => typeof value !== 'number' || !Number.isFinite(value))) return []
        const costs: Partial<Record<CostCurrency, number>> = {}
        if (raw.costs && typeof raw.costs === 'object') {
          for (const currency of ['CNY', 'USD'] as const) {
            const amount = (raw.costs as Partial<Record<CostCurrency, unknown>>)[currency]
            if (typeof amount === 'number' && Number.isFinite(amount)) costs[currency] = Math.max(0, amount)
          }
        }
        const currencies = (['CNY', 'USD'] as const).filter((currency) => typeof costs[currency] === 'number')
        const rawCost = typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? Math.max(0, raw.cost) : undefined
        const cost = rawCost ?? (currencies.length === 1 ? costs[currencies[0]] : undefined)
        const currency: CostCurrency | undefined = raw.currency === 'USD' || raw.currency === 'CNY'
          ? raw.currency
          : currencies.length === 1 ? currencies[0] : undefined
        const costUnavailable = raw.costUnavailable === true
        return [{
          id: raw.id,
          startedAt: raw.startedAt as number,
          finishedAt: raw.finishedAt as number,
          input: raw.input as number,
          output: raw.output as number,
          cache: raw.cache as number,
          requests: raw.requests as number,
          webRequests: typeof raw.webRequests === 'number' && Number.isFinite(raw.webRequests) ? raw.webRequests : undefined,
          ...(cost !== undefined ? { cost } : {}),
          ...(currency ? { currency } : {}),
          ...(currencies.length ? { costs } : {}),
          ...(costUnavailable ? { costUnavailable } : {}),
          ...(typeof raw.context === 'number' && Number.isFinite(raw.context) && raw.context > 0 ? { context: raw.context } : {}),
          outputRate: sanitizeOutputRate(raw.outputRate),
          failed: raw.failed === true ? true : undefined,
  }]
      }) : []
      return {
        queue,
        active: typeof parsed.active === 'string' && parsed.active ? parsed.active : undefined,
        report: typeof parsed.report === 'string' && parsed.report ? parsed.report : undefined,
        tasks: tasks.length ? tasks : undefined,
      }
    } catch {
      return { queue: [] }
    }
  },

  async saveWorkState(appId: string, state: AppWorkState): Promise<void> {
    await bridge.store.saveWorkState({ appId, json: JSON.stringify(state) })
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

  async getAgentConfig(purpose: ModelPurpose = 'chat'): Promise<AgentConfig> {
    const stored = await bridge.store.getAgentConfig()
    // Only routes, per-provider keys, thinking level, compaction trigger and subagent concurrency
    // are user choices; endpoints, wire models and context windows come from the allowlist catalog.
    return resolveAgentConfig(normalizeModelSettings(stored), purpose)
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
  async openDraft(appId: string, title: string, background = false, taskId?: string): Promise<void> {
    await bridge.preview.openDraft({ appId, title, background, taskId })
  },
  async openRelease(appId: string, title: string, background = false, taskId?: string): Promise<void> {
    await bridge.preview.openRelease({ appId, title, background, taskId })
  },
  async closePreview(): Promise<void> {
    await bridge.preview.closePreview({})
  },
  async closeBackground(appId: string): Promise<void> {
    await bridge.preview.closeBackgroundPreview({ appId })
  },
  async screenshot(appId: string): Promise<string> {
    return (await bridge.preview.screenshot({ appId })).dataUrl
  },
  async inspect(appId: string): Promise<Inspection> {
    return bridge.preview.inspect({ appId })
  },
  async click(appId: string, options: { testId?: string; text?: string; x?: number; y?: number }): Promise<void> {
    await bridge.preview.click({ appId, ...options })
  },
  async input(appId: string, options: { testId?: string; label?: string; value: string }): Promise<void> {
    await bridge.preview.input({ appId, ...options })
  },
  async logs(appId: string): Promise<string[]> {
    return (await bridge.preview.logs({ appId })).logs
  },
  async settle(ms: number): Promise<void> {
    await bridge.preview.settle({ ms })
  },
}
