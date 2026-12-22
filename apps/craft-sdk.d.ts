/** Host module every App may import; the project compiler resolves it from window.CraftRuntime. */
interface Window {
  CRAFT_CONTEXT?: { appId: string; environment: 'draft' | 'release'; scheduleId?: string; developmentTaskId?: string }
  /** System Header/hardware Back: true consumes an internal navigation, false exits the root. */
  craftSystemBack?: () => boolean
}

declare module '@craft/sdk' {
  export const storage: {
    /** Resolves the stored JSON value, or `fallback` when absent or unreadable. */
    get<T>(name: string, fallback: T): Promise<T>
    set<T>(name: string, value: T): Promise<void>
    remove(name: string): Promise<void>
  }

  /** One durable scheduled task as the device stores it, with the outcome of its latest run. */
  export interface ScheduleTask {
    id: string
    title: string
    brief: string
    kind: 'reminder' | 'agent'
    /** When the task was first asked to run. */
    runAt: number
    /** When it runs next; equal to runAt for a task that has not run yet. */
    nextRunAt: number
    /** 0 for a one-shot task. */
    intervalMinutes: number
    /** User-facing recurrence, e.g. value 1 + unit days. */
    intervalValue: number
    intervalUnit: '' | 'hours' | 'days' | 'months'
    enabled: boolean
    status: 'scheduled' | 'completed' | 'failed'
    createdAt: number
    lastRunAt: number
    lastResult: string
    lastError: string
  }

  export const schedules: {
    /** The user's scheduled tasks and the device clock; the first-party schedules App only. */
    list(): Promise<{ now: number; tasks: ScheduleTask[] }>
  }

  export type BuiltInChatWallpaper = 'default' | 'mist' | 'sunset' | 'forest' | 'aurora' | 'drift'
  export interface WallpaperImage {
    source: 'image'
    /** Served from Craft's private storage; it remains available after the original photo is deleted. */
    uri: 'https://craft.local/__wallpaper__'
  }
  export type ChatWallpaper = BuiltInChatWallpaper | WallpaperImage
  export interface ModelBalance {
    available: boolean
    currency: string
    total: string
  }
  export interface ModelUsageLimit {
    id: 'rolling' | 'weekly' | 'monthly'
    status: 'ok' | 'rate-limited'
    /** Used share of the limit, 0-100. */
    percent: number
    /** ISO-8601 timestamp when this window resets. */
    resetsAt: string
  }
  export interface ModelUsage {
    limits: ModelUsageLimit[]
  }
  export type ProviderId = 'deepseek' | 'opencode-go'
  export type ReasoningEffort = 'none' | 'low' | 'high' | 'max'
  export type CostCurrency = 'CNY' | 'USD'
  export interface ModelProvider {
    id: ProviderId
    name: string
    /** Model id shown to the user; OpenCode Go uses the `opencode-go/<model>` form. */
    model: string
    contextWindow: number
    efforts: ReasoningEffort[]
    defaultEffort: ReasoningEffort
    capabilities: {
      /** `deepseek`: provider search/fetch APIs; `public`: keyless public search and local reader. */
      web: 'deepseek' | 'public'
      speech: boolean
      balance: boolean
      usage: boolean
    }
  }
  export interface ModelSettings {
    provider: ProviderId
    /** Per-provider API keys; an empty string clears that provider's saved key. */
    apiKeys: Partial<Record<ProviderId, string>>
    reasoningEffort: ReasoningEffort
    compactionPercent: number
  }
  export type PermissionId = 'storage' | 'notifications' | 'battery' | 'background' | 'exactAlarm' | 'microphone' | 'calendar' | 'contacts' | 'location'
  export interface PermissionItem {
    id: PermissionId
    granted: boolean
    state: 'granted' | 'denied' | 'settings'
  }
  export interface SettingsData extends ModelSettings {
    wallpaper: ChatWallpaper
  }

  /** Manifest-gated Settings API. No App handles native action names or bridge objects. */
  export const settings: {
    get(): SettingsData
    /** The model providers the host supports, with model and capability metadata. */
    providers(): ModelProvider[]
    saveConfig(config: ModelSettings): void
    setWallpaper(wallpaper: BuiltInChatWallpaper): void
    /** Opens the system photo picker and applies the chosen image to the chat background. */
    pickWallpaper(): void
    /** Opens the selected provider's API key page in the browser. */
    openApiKeyPage(provider: ProviderId): void
    /** Reads the saved provider key's account balance; providers without one reject. */
    balance(provider?: ProviderId): Promise<ModelBalance>
    /** Reads the saved provider key's account usage limits; providers without them reject. */
    usage(provider?: ProviderId): Promise<ModelUsage>
    /** Current host permission states for the Settings permission page. */
    permissions(): PermissionItem[]
    /** Opens the relevant system permission page or runtime permission dialog. */
    openPermission(id: PermissionId): void
  }

  export interface DevelopmentTodo {
    id: string
    content: string
    status: 'pending' | 'in_progress' | 'completed'
  }
  export interface DevelopmentIcon {
    svg: string
    background: string
  }
  export interface DevelopmentTaskUsage {
    id?: string
    startedAt: number
    finishedAt?: number
    input: number
    output: number
    /** Model output tokens per second, excluding tool execution and other non-model wait. */
    outputRate?: number
    cache: number
    /** Cached prompt share as a 0-100 percentage. */
    cacheRate: number
    requests: number
    webRequests?: number
    /** Estimated cost at the provider's list prices, in `currency`. */
    cost: number
    /** Absent on older records, where it is CNY. */
    currency?: CostCurrency
  }
  export interface DevelopmentProject {
    id: string
    name: string
    icon?: DevelopmentIcon
    /** Published, idle, and without an unfinished task plan. */
    completed?: boolean
    state: 'running' | 'queued' | 'idle'
    queued: number
    /** When the current run was requested, in epoch milliseconds. */
    startedAt: number
    latestAction: string
    todos: DevelopmentTodo[]
    /** Running task's usage (zeroed until its first round reports), or the latest finished task's usage when idle. */
    taskUsage?: DevelopmentTaskUsage
    /** Finished task records, newest first; never includes the running task. */
    taskHistory?: DevelopmentTaskUsage[]
  }
  export interface DevelopmentSnapshot {
    generatedAt?: number
    projects: DevelopmentProject[]
  }

  export type AppLifecycleState = 'active' | 'paused'
  /** Host-driven App visibility state: paused while the App is covered by the host sheet,
   *  backgrounded, screen-locked, or behind a focused system dialog. */
  export const lifecycle: {
    readonly state: AppLifecycleState
    /** Calls listener immediately with the current state, then on every pause/resume transition. */
    subscribe(listener: (state: AppLifecycleState) => void): () => void
  }

  /** Process-memory Development App feed, refreshed by the host while work sessions run. */
  export const development: {
    snapshot(): DevelopmentSnapshot
    /** The task selected by a chat card, when the App was opened directly into details. */
    readonly initialTaskId?: string
  }
}
