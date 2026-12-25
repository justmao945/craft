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
    /** `rolling` is the 5-hour window, `weekly` is 7 days, `monthly` is the monthly window. */
    id: 'rolling' | 'weekly' | 'monthly'
    /** `rate-limited` means the window is blocking requests until it resets. */
    status: 'ok' | 'rate-limited'
    /** Used share of the limit, 0-100. */
    percent: number
    /** ISO-8601 timestamp when this window resets; absent when the provider omits it. */
    resetsAt?: string
  }
  export interface ModelUsage {
    limits: ModelUsageLimit[]
  }
  export type ProviderId = 'deepseek' | 'opencode-go' | 'kimi-code'
  export type ModelPurpose = 'chat' | 'development' | 'tasks' | 'subagent'
  export type ReasoningEffort = 'none' | 'low' | 'high' | 'max'
  export type CostCurrency = 'CNY' | 'USD'
  export interface ModelRoute {
    provider: ProviderId
    /** Stable model id from the provider's catalog; shown and stored as-is. */
    model: string
    /** Thinking effort selected for this purpose; must be one of the model's `efforts`. */
    effort: ReasoningEffort
  }
  export interface ModelDefinition {
    id: string
    name: string
    description?: string
    contextWindow: number
    efforts: ReasoningEffort[]
    defaultEffort: ReasoningEffort
  }
  export interface ModelProvider {
    id: ProviderId
    name: string
    models: ModelDefinition[]
    capabilities: {
      /** `deepseek`: DeepSeek search/fetch; `kimi`: Kimi Code search/fetch; `public`: keyless public search and local reader. */
      web: 'deepseek' | 'kimi' | 'public'
      speech: boolean
      balance: boolean
      /** Account usage limits: OpenCode Go meters or Kimi Code plan quota. */
      usage: boolean
    }
  }
  export interface ModelSettings {
    /** One independently routed model and thinking effort per purpose. */
    routes: Record<ModelPurpose, ModelRoute>
    /** Per-provider API keys; an empty string clears that provider's saved key. */
    apiKeys: Partial<Record<ProviderId, string>>
    compactionPercent: number
    /** Max subagents running at once per parent session (1-6, default 3); extras queue. */
    subagentConcurrency: number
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
  /** Dynamic prompt additions the runtime applies around a displayed prompt at run time. */
  export type AgentPromptNote =
    | 'persona'
    | 'developmentGuide'
    | 'appBinding'
    | 'availableTools'
    | 'todoPlan'
    | 'scheduleTime'
    | 'scheduleBrief'
  export interface AgentToolInfo {
    /** Tool name exactly as offered to the model. */
    name: string
    /** Concise description derived from the runtime tool schema. */
    description: string
  }
  export interface AgentVariant {
    /** Stable variant id; the Settings App labels it by purpose and id. */
    id: string
    /** Real system prompt, or a template with placeholders filled by the runtime. */
    prompt: string
    /** Contextual additions applied at run time; never a static replacement for the full prompt. */
    notes: AgentPromptNote[]
    /** Tools offered to the model in this context; empty when the agent has no tools. */
    tools: AgentToolInfo[]
  }
  export interface AgentDefinition {
    purpose: ModelPurpose
    variants: AgentVariant[]
  }
  export interface AgentDefinitionsSnapshot {
    agents: AgentDefinition[]
  }

  /** Manifest-gated Settings API. No App handles native action names or bridge objects. */
  export const settings: {
    get(): SettingsData
    /** The model providers the host supports, with their model catalogs and capability metadata. */
    providers(): ModelProvider[]
    /** Read-only configured agent prompts and tools; manifest-gated to Settings only. */
    agents(): AgentDefinitionsSnapshot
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
  /** Catalog-resolved model identity; never contains API keys or stored endpoints. */
  export interface DevelopmentModel {
    provider: ProviderId
    providerName: string
    model: string
    modelName: string
    contextWindow: number
  }
  export interface DevelopmentTaskUsage {
    id?: string
    startedAt: number
    finishedAt?: number
    input: number
    output: number
    cache: number
    /** Cached prompt share as a 0-100 percentage. */
    cacheRate: number
    requests: number
    webRequests?: number
    /** Estimated cost when all rounds share one currency, at the model's list prices. */
    cost?: number
    /** Absent on older records, where it is CNY. */
    currency?: CostCurrency
    /** Per-currency totals when providers/models with different currencies were mixed. */
    costs?: Partial<Record<CostCurrency, number>>
    /** Some rounds had no official per-token price (subscription plans). */
    costUnavailable?: boolean
    /** Real prompt tokens of the latest parent development round: the live context size. */
    context?: number
    /** Model output speed in tokens/second: provider completion tokens divided by cumulative time
     *  from each round's first output fragment (content/reasoning/tool-call) to its last output
     *  fragment. Prefill, tool/build/confirmation waits and post-generation stream trailer/EOF
     *  waits are excluded; absent when not measurable. */
    outputRate?: number
    /** Live approximate streaming speed while tokens arrive; absent once real usage calibrates it.
     *  Never present on finished task history records. */
    liveOutputRate?: number
  }
  export interface DevelopmentAgentUsage {
    input: number
    output: number
    cache: number
    /** Cached prompt share as a 0-100 percentage. */
    cacheRate: number
    requests: number
    webRequests?: number
    cost?: number
    currency?: CostCurrency
    costs?: Partial<Record<CostCurrency, number>>
    costUnavailable?: boolean
    /** Real prompt tokens of this agent's latest round: its own live context size. */
    context?: number
    /** This agent's own measured output speed in tokens/second; absent when not measurable. */
    outputRate?: number
    /** Live streaming estimate for this agent while a round produces tokens; UI marks it approximate. */
    liveOutputRate?: number
  }
  export type DevelopmentAgentStatus = 'queued' | 'running' | 'completed' | 'failed' | 'idle'
  /** One model-backed agent of a Development run: the main agent or a delegate child. */
  export interface DevelopmentAgent {
    /** Stable runtime owner for this run, shared by queued -> running -> terminal updates. */
    id: string
    role: 'main' | 'subagent'
    status: DevelopmentAgentStatus
    /** Actual catalog-resolved model when started; absent while a queued child has not started. */
    model?: DevelopmentModel
    /** Delegate subtask brief, when this card is a subagent. */
    task?: string
    /** Latest readable action; never includes credentials. */
    action?: string
    /** True while the latest action is an active network-retry status. */
    retrying?: boolean
    startedAt?: number
    finishedAt?: number
    /** Failure text when the agent ended unsuccessfully. */
    error?: string
    /** This agent's own usage; absent before its first live estimate or reported round. */
    usage?: DevelopmentAgentUsage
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
    /** Main development agent: actual run telemetry while running, saved route when idle. */
    mainAgent?: DevelopmentAgent
    /** Current run's delegate children in creation order, terminal ones kept until the run ends. */
    subagents?: DevelopmentAgent[]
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
