import { settings } from '@craft/sdk'
import type {
  BuiltInChatWallpaper,
  ChatWallpaper,
  ModelBalance,
  ModelDefinition,
  ModelProvider,
  ModelPurpose,
  ModelRoute,
  ModelSettings,
  ModelUsage,
  ModelUsageLimit,
  PermissionId,
  ProviderId,
  ReasoningEffort,
  SettingsData,
} from '@craft/sdk'
import {
  MODEL_PURPOSES,
  PROVIDER_IDS,
  asRecord,
  defaultRoutes,
  isEffort,
  isProviderId,
  normalizeSubagentConcurrency,
} from './model-config'

export const zh = navigator.language.toLowerCase().startsWith('zh')

export const LABELS = {
  title: zh ? '设置' : 'Settings',
  back: zh ? '返回' : 'Back',
  agents: zh ? '智能体' : 'Agents',
  agentsHint: zh
    ? '为聊天、开发、定时任务和子代理分别配置模型、生成偏好、提示词与工具'
    : 'Configure the model, generation preferences, prompt and tools for chat, development, scheduled tasks and subagents',
  agentRoute: zh ? '当前模型' : 'Current model',
  agentChangeModel: zh ? '更换模型' : 'Change model',
  agentModelPickerHint: zh
    ? '选择后自动保存；思考强度可在智能体详情中调整'
    : 'Selection saves automatically; thinking effort is adjusted on the agent page',
  agentPreferences: zh ? '生成偏好' : 'Generation preferences',
  agentContext: zh ? '提示词与工具' : 'Prompt & tools',
  pickModel: zh ? '选择模型' : 'Choose model',
  agentPrompt: zh ? '系统提示词' : 'System prompt',
  agentTools: zh ? '可用工具' : 'Tools',
  agentNoTools: zh ? '在此场景中没有可用工具' : 'No tools available in this context',
  agentNoToolsSummary: zh ? '无工具' : 'No tools',
  agentDefinitionUnavailable: zh
    ? '无法读取此智能体的提示词与工具定义'
    : "Could not load this agent's prompt and tool definitions",
  agentDefinitionsFallback: zh
    ? '智能体提示词与工具定义暂不可用，请重新打开设置或稍后重试'
    : 'Agent prompt and tool definitions are unavailable; reopen Settings or try again later',
  agentCompactionHint: zh
    ? '聊天、开发和子代理共用；每个运行按所选模型上下文窗口的这一比例触发压缩'
    : "Shared by chat, development and subagents; each run compacts at this share of its model's context window",
  providers: zh ? '大模型' : 'Models',
  providerHint: zh
    ? '已登录表示本机已保存 API Key；密钥仅加密保存在本机'
    : 'Signed in means an API key is saved; keys stay encrypted on this device',
  service: zh ? '模型服务' : 'Model service',
  apiKey: 'API Key',
  planKey: zh ? '套餐 API Key' : 'Plan API key',
  applyKey: zh ? '申请 API Key' : 'Get API key',
  applyPlanKey: zh ? '获取套餐 API Key' : 'Get plan API key',
  keyPlaceholder: zh ? '粘贴 API Key' : 'Paste API key',
  keyHint: zh
    ? '从服务商控制台复制 API Key，粘贴后保存即可在此设备使用。'
    : 'Copy an API key from the provider console, paste it and save it for this device.',
  planKeyHint: zh
    ? '使用 Kimi Code 套餐 API Key 登录。请先在 Kimi Code 控制台创建或复制套餐 API Key，再粘贴保存。'
    : 'Sign in with a Kimi Code plan API key. Create or copy one in the Kimi Code console, then paste and save it.',
  showKey: zh ? '显示 API Key' : 'Show API key',
  hideKey: zh ? '隐藏 API Key' : 'Hide API key',
  clearInput: zh ? '清空' : 'Clear',
  clearSavedHint: zh
    ? '保存后将清除已保存的 API Key，相关智能体将无法运行。'
    : 'Saving removes the saved API key; agents using this service cannot run.',
  saveKeyClear: zh ? '保存并清除' : 'Save and remove',
  saveFailed: zh ? '保存失败，请重试' : 'Could not save. Try again',
  openLinkError: zh ? '无法打开浏览器' : 'Could not open the browser',
  account: zh ? '账户信息' : 'Account',
  accountHint: zh ? '来自服务商，仅供参考' : 'From the provider, for reference',
  planAccountHint: zh ? '套餐额度来自服务商，仅供参考' : 'Plan quota from the provider, for reference',
  configured: zh ? '已登录' : 'Signed in',
  notConfigured: zh ? '未登录' : 'Not signed in',
  usedFor: zh ? '用于：' : 'Used by: ',
  notUsed: zh ? '未被任何智能体使用' : 'Not used by any agent',
  effort: zh ? '思考强度' : 'Thinking effort',
  effortHint: zh ? '仅作用于当前智能体，可选档位由所选模型决定' : 'Applies to this agent only; available levels depend on the selected model',
  effortMeta: (value: string) => zh ? `思考强度：${value}` : `Thinking: ${value}`,
  save: zh ? '保存' : 'Save',
  signIn: zh ? '登录' : 'Sign in',
  saved: zh ? '已保存' : 'Saved',
  autoSave: zh ? '更改自动保存' : 'Changes save automatically',
  saving: zh ? '正在保存…' : 'Saving…',
  retry: zh ? '重试' : 'Retry',
  compaction: zh ? '压缩阈值' : 'Compaction threshold',
  compactionTrigger: (tokens: string) => zh ? `上下文约 ${tokens} 时压缩` : `Compacts at about ${tokens} of context`,
  compactionInvalid: zh ? '请输入 1–100 的整数' : 'Enter a whole number from 1 to 100',
  subagentConcurrency: zh ? '子代理并发' : 'Subagent concurrency',
  subagentConcurrencyHint: zh
    ? '每个父会话最多同时运行的子代理数，超出排队'
    : 'Max subagents running at once per parent session; extras queue',
  subagentConcurrencyDecrease: zh ? '减少子代理并发' : 'Decrease subagent concurrency',
  subagentConcurrencyIncrease: zh ? '增加子代理并发' : 'Increase subagent concurrency',
  subagentConcurrencyNote: zh
    ? '聊天助手、定时任务助手和开发助手都可调用子代理。所有子代理不能再次 delegate 或调用 work；定时任务子代理无工具。'
    : 'Chat, scheduled agent tasks and App development can all call subagents. No subagent can delegate again or call work; scheduled-task subagents have no tools.',
  effortNone: zh ? '关闭' : 'Off',
  effortLow: zh ? '低' : 'Low',
  effortHigh: zh ? '高' : 'High',
  effortMax: zh ? '最高' : 'Max',
  purposeChat: zh ? '聊天助手' : 'Chat assistant',
  purposeDevelopment: zh ? '开发助手' : 'Development agent',
  purposeTasks: zh ? '定时任务助手' : 'Scheduled agent',
  purposeSubagent: zh ? '子代理' : 'Subagent',
  purposeChatHint: zh ? '日常对话、问答与任务协调' : 'Everyday conversation, questions and task supervision',
  purposeDevelopmentHint: zh ? '编写与修改应用' : 'Build and edit apps',
  purposeTasksHint: zh ? '按计划自动运行的助手任务' : 'Agent tasks that run on a schedule',
  purposeSubagentHint: zh ? '并行处理独立子任务' : 'Parallel independent subtasks',
  currentModel: zh ? '当前使用' : 'Current',
  routeLogin: zh ? '去登录' : 'Sign in',
  routeNoKey: zh ? '未登录，此智能体无法运行' : 'Not signed in — this agent cannot run',
  noModels: zh ? '暂无可用模型' : 'No models available',
  catalogFallback: zh ? '模型目录暂不可用，当前显示内置基础列表' : 'Model catalog unavailable; showing built-in basics',
  settingsFallback: zh ? '无法读取已保存的配置，当前显示默认设置' : 'Could not read saved settings; showing defaults',
  webDeepSeek: zh ? '联网：DeepSeek 搜索与网页读取' : 'Web: DeepSeek search and reader',
  webKimi: zh ? '联网：Kimi Code 搜索与网页读取' : 'Web: Kimi Code search and reader',
  webPublic: zh ? '联网：公共搜索 + 本地网页读取' : 'Web: public search + local reader',
  speechOn: zh ? '语音：朗读与语音输入' : 'Speech: read aloud and voice input',
  speechOff: zh ? '语音：不可用' : 'Speech: unavailable',
  permissions: zh ? '权限' : 'Permissions',
  permissionsHint: zh ? '点击权限项前往系统设置开启；返回后状态会自动刷新' : 'Tap a permission to open its system setting; status refreshes when you return',
  permissionsSubtitle: zh ? '存储、通知、后台运行与工具权限' : 'Storage, notifications, background access and tools',
  granted: zh ? '已开启' : 'On',
  notGranted: zh ? '未开启' : 'Off',
  manual: zh ? '系统设置' : 'System',
  wallpaper: zh ? '壁纸' : 'Wallpaper',
  wallpaperHint: zh ? '选择静态、动态或手机图片作为聊天背景' : 'Choose a still, animated or device image for the chat background',
  wallpaperDefault: zh ? '默认' : 'Default',
  wallpaperMist: zh ? '薄雾' : 'Mist',
  wallpaperSunset: zh ? '晚霞' : 'Sunset',
  wallpaperForest: zh ? '森林' : 'Forest',
  wallpaperAurora: zh ? '极光' : 'Aurora',
  wallpaperDrift: zh ? '流光' : 'Drift',
  wallpaperImage: zh ? '手机图片' : 'Device image',
  pickWallpaperError: zh ? '无法使用这张图片，请换一张' : 'Could not use that image. Try another one',
  balance: zh ? '账户余额' : 'Account balance',
  balanceLoading: zh ? '读取中…' : 'Loading…',
  balanceEmpty: zh ? '保存 API Key 后显示' : 'Save an API key to see it',
  balanceError: zh ? '获取失败，点击重试' : 'Could not load. Tap to retry',
  balanceUnavailable: zh ? '当前不可用' : 'Currently unavailable',
  balanceAvailable: zh ? '可使用' : 'Available',
  refreshBalance: zh ? '刷新余额' : 'Refresh balance',
  usage: zh ? '用量限额' : 'Usage limits',
  planUsage: zh ? '套餐额度' : 'Plan quota',
  usageLoading: zh ? '读取中…' : 'Loading…',
  usageEmpty: zh ? '保存 API Key 后显示' : 'Save an API key to see it',
  planUsageEmpty: zh ? '保存套餐 API Key 后显示' : 'Save a plan API key to see it',
  usageError: zh ? '获取失败，点击重试' : 'Could not load. Tap to retry',
  refreshUsage: zh ? '刷新用量' : 'Refresh usage',
  usageRolling: zh ? '5小时' : '5 hours',
  usageWeekly: zh ? '7天' : '7 days',
  usageMonthly: zh ? '每月' : 'Monthly',
  usageLimited: zh ? '已达上限' : 'Limit reached',
  usageRateLimited: zh ? '已限流' : 'Rate limited',
  usageResetUnavailable: zh ? '未提供重置时间' : 'Reset time unavailable',
  usageNoLimits: zh ? '服务商未返回用量信息' : 'The provider reported no usage limits',
}

export const PERMISSION_ROWS: Array<{ id: PermissionId; title: string; hint: string }> = [
  { id: 'storage', title: zh ? '所有文件访问' : 'All files access', hint: zh ? '读取和保存聊天、应用源码与截图' : 'Read and save chats, App sources and screenshots' },
  { id: 'notifications', title: zh ? '通知' : 'Notifications', hint: zh ? '后台任务、提醒和定时任务完成通知' : 'Agent runs, reminders and schedule results' },
  { id: 'battery', title: zh ? '忽略电池优化' : 'Ignore battery optimization', hint: zh ? '减少后台任务被系统限制' : 'Reduce system limits on background work' },
  { id: 'background', title: zh ? '自启动与后台运行' : 'Autostart & background', hint: zh ? '部分机型需在应用信息中允许自启动和后台高耗电' : 'Some devices require autostart and background power in App info' },
  { id: 'exactAlarm', title: zh ? '精确闹钟' : 'Exact alarms', hint: zh ? '让定时任务准点触发' : 'Fire scheduled tasks on time' },
  { id: 'microphone', title: zh ? '麦克风' : 'Microphone', hint: zh ? '语音输入和录音' : 'Voice input and recording' },
  { id: 'calendar', title: zh ? '日历' : 'Calendar', hint: zh ? '创建、查询和修改日程' : 'Read and edit calendar events' },
  { id: 'contacts', title: zh ? '联系人' : 'Contacts', hint: zh ? '按姓名或号码查找联系人' : 'Find contacts by name or number' },
  { id: 'location', title: zh ? '位置信息' : 'Location', hint: zh ? '获取当前所在位置' : 'Current device location' },
]

export const WALLPAPERS: BuiltInChatWallpaper[] = ['default', 'mist', 'sunset', 'forest', 'aurora', 'drift']

export type Page = 'home' | 'agents' | 'agent' | 'agentModel' | 'providers' | 'provider' | 'wallpaper' | 'permissions'
export type ProviderReturn = 'providers' | 'agents' | 'agent' | 'agentModel'

export const hasKey = (apiKeys: Partial<Record<ProviderId, string>> | undefined, provider: ProviderId) =>
  !!apiKeys?.[provider]?.trim()

export const effortLabel = (effort: ReasoningEffort) => {
  if (effort === 'none') return LABELS.effortNone
  if (effort === 'low') return LABELS.effortLow
  if (effort === 'max') return LABELS.effortMax
  return LABELS.effortHigh
}

export const purposeLabel = (purpose: ModelPurpose) =>
  purpose === 'chat'
    ? LABELS.purposeChat
    : purpose === 'development'
      ? LABELS.purposeDevelopment
      : purpose === 'tasks'
        ? LABELS.purposeTasks
        : LABELS.purposeSubagent

export const purposeHint = (purpose: ModelPurpose) =>
  purpose === 'chat'
    ? LABELS.purposeChatHint
    : purpose === 'development'
      ? LABELS.purposeDevelopmentHint
      : purpose === 'tasks'
        ? LABELS.purposeTasksHint
        : LABELS.purposeSubagentHint

export const tokenLabel = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '—'
  return value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`
}

export const contextLabel = (providerId: ProviderId, model: ModelDefinition) => {
  const size = tokenLabel(model.contextWindow)
  if (providerId === 'kimi-code') {
    return zh ? `最高 ${size} 上下文` : `Up to ${size} context`
  }
  return zh ? `${size} 上下文` : `${size} context`
}

export const formatResetTime = (value: string) => {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return value
  return date.toLocaleString(zh ? 'zh-CN' : 'en-US', { month: 'numeric', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export const wallpaperName = (wallpaper: ChatWallpaper): string => typeof wallpaper === 'string'
  ? LABELS[`wallpaper${wallpaper[0].toUpperCase()}${wallpaper.slice(1)}` as keyof typeof LABELS] as string
  : LABELS.wallpaperImage

export const providerKeyLabel = (provider: ModelProvider) =>
  provider.id === 'kimi-code' ? LABELS.planKey : LABELS.apiKey

export const providerKeyPlaceholder = (provider: ModelProvider) => {
  if (provider.id === 'kimi-code') return zh ? '粘贴套餐 API Key' : 'Paste plan API key'
  if (provider.id === 'deepseek') return 'sk-…'
  return LABELS.keyPlaceholder
}

export const providerKeyHint = (provider: ModelProvider) =>
  provider.id === 'kimi-code' ? LABELS.planKeyHint : LABELS.keyHint

export const providerApplyLabel = (provider: ModelProvider) =>
  provider.id === 'kimi-code' ? LABELS.applyPlanKey : LABELS.applyKey

export const providerAccountHint = (provider: ModelProvider) => provider.id === 'kimi-code' ? LABELS.planAccountHint : LABELS.accountHint
export const providerUsageTitle = (provider: ModelProvider) => provider.id === 'kimi-code' ? LABELS.planUsage : LABELS.usage
export const providerUsageEmpty = (provider: ModelProvider) => provider.id === 'kimi-code' ? LABELS.planUsageEmpty : LABELS.usageEmpty
export const usageLimitLabel = (id: ModelUsageLimit['id']) => id === 'rolling' ? LABELS.usageRolling : id === 'weekly' ? LABELS.usageWeekly : LABELS.usageMonthly

export const providerUsageLabel = (providerId: ProviderId, routes: Record<ModelPurpose, ModelRoute>) => {
  const used = MODEL_PURPOSES.filter((purpose) => routes[purpose]?.provider === providerId)
  if (used.length === 0) return LABELS.notUsed
  return LABELS.usedFor + used.map(purposeLabel).join(zh ? '、' : ', ')
}

const normalizeWallpaper = (value: unknown): ChatWallpaper => {
  if (typeof value === 'string' && (WALLPAPERS as string[]).includes(value)) return value as BuiltInChatWallpaper
  if (asRecord(value) && value.source === 'image') return { source: 'image', uri: 'https://craft.local/__wallpaper__' }
  return 'default'
}

const normalizeApiKeys = (value: unknown): Partial<Record<ProviderId, string>> => {
  const keys: Partial<Record<ProviderId, string>> = {}
  if (!asRecord(value)) return keys
  for (const id of PROVIDER_IDS) {
    if (typeof value[id] === 'string') keys[id] = value[id] as string
  }
  return keys
}

const lookupRouteModel = (value: unknown, catalog: ModelProvider[]) => {
  if (!asRecord(value) || !isProviderId(value.provider) || typeof value.model !== 'string' || !value.model) return null
  const provider = catalog.find((item) => item.id === value.provider)
  const model = provider?.models.find((item) => item.id === value.model)
  return provider && model ? { provider, model } : null
}

/** New routes carry their own effort; legacy routes inherit raw.reasoningEffort only when
 *  their model accepts it, otherwise they start at the model's default. */
const migrateRoute = (value: unknown, catalog: ModelProvider[], fallback: ModelRoute, legacyEffort: unknown): ModelRoute => {
  const found = lookupRouteModel(value, catalog)
  if (!found) return { ...fallback }
  const raw = value as Record<string, unknown>
  const rawEffort = raw.effort
  const effort = isEffort(rawEffort) && found.model.efforts.includes(rawEffort)
    ? rawEffort
    : rawEffort === undefined || rawEffort === null
      ? isEffort(legacyEffort) && found.model.efforts.includes(legacyEffort)
        ? legacyEffort
        : found.model.defaultEffort
      : found.model.defaultEffort
  return { provider: found.provider.id, model: found.model.id, effort }
}

export function loadSettings(catalog: ModelProvider[]): { data: SettingsData; settingsFallback: boolean } {
  const base: SettingsData = {
    routes: defaultRoutes(catalog),
    apiKeys: {},
    compactionPercent: 50,
    subagentConcurrency: normalizeSubagentConcurrency(undefined),
    wallpaper: 'default',
  }
  try {
    const raw: unknown = settings.get()
    if (!asRecord(raw)) return { data: base, settingsFallback: true }
    const rawRoutes = asRecord(raw.routes) ? raw.routes : null
    const legacyEffort = raw.reasoningEffort
    let complete = !!rawRoutes
    const nextRoutes = defaultRoutes(catalog)
    if (rawRoutes) {
      for (const purpose of MODEL_PURPOSES) {
        if (purpose === 'tasks') continue
        const rawRoute = rawRoutes[purpose]
        if (lookupRouteModel(rawRoute, catalog)) {
          nextRoutes[purpose] = migrateRoute(rawRoute, catalog, nextRoutes[purpose], legacyEffort)
        } else {
          complete = false
        }
      }
      const rawTasks = rawRoutes.tasks
      if (rawTasks === undefined || rawTasks === null) {
        // Old settings had no scheduled-run route: keep the old chat route for it.
        nextRoutes.tasks = { ...nextRoutes.chat }
      } else if (lookupRouteModel(rawTasks, catalog)) {
        nextRoutes.tasks = migrateRoute(rawTasks, catalog, nextRoutes.tasks, legacyEffort)
      } else {
        complete = false
      }
    }
    const rawCompaction = typeof raw.compactionPercent === 'number' && Number.isFinite(raw.compactionPercent)
      ? Math.round(raw.compactionPercent)
      : 50
    const compactionPercent = Math.min(100, Math.max(1, rawCompaction))
    return {
      data: {
        routes: nextRoutes,
        apiKeys: normalizeApiKeys(raw.apiKeys),
        compactionPercent,
        subagentConcurrency: normalizeSubagentConcurrency(raw.subagentConcurrency),
        wallpaper: normalizeWallpaper(raw.wallpaper),
      },
      settingsFallback: !complete,
    }
  } catch {
    return { data: base, settingsFallback: true }
  }
}

export function parseThreshold(text: string): { value: number | null; error: boolean } {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return { value: null, error: true }
  const value = Number(trimmed)
  if (!Number.isInteger(value) || value < 1 || value > 100) return { value: null, error: true }
  return { value, error: false }
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return `${fallback}：${error.message.trim()}`.replace('：', zh ? '：' : ': ')
  if (typeof error === 'string' && error.trim()) return `${fallback}${zh ? '：' : ': '}${error.trim()}`
  return fallback
}

export type BalanceState = { status: 'idle' | 'loading' | 'empty' | 'error' } | { status: 'ready'; value: ModelBalance }
export type UsageState = { status: 'idle' | 'loading' | 'empty' | 'error' } | { status: 'ready'; value: ModelUsage }

export async function readBalance(provider: ProviderId, configured: boolean): Promise<BalanceState> {
  if (!configured) return { status: 'empty' }
  try {
    return { status: 'ready', value: await settings.balance(provider) }
  } catch {
    return { status: 'error' }
  }
}

export async function readUsage(provider: ProviderId, configured: boolean): Promise<UsageState> {
  if (!configured) return { status: 'empty' }
  try {
    return { status: 'ready', value: await settings.usage(provider) }
  } catch {
    return { status: 'error' }
  }
}

export type { ModelProvider, ModelPurpose, ModelRoute, ModelSettings, ProviderId, SettingsData }
