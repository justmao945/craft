import { settings } from '@craft/sdk'
import type { BuiltInChatWallpaper, ChatWallpaper, ModelBalance, ModelProvider, ModelUsage, PermissionId, ProviderId, SettingsData } from '@craft/sdk'

export const zh = navigator.language.toLowerCase().startsWith('zh')
export const LABELS = {
  title: zh ? '设置' : 'Settings',
  back: zh ? '返回' : 'Back',
  model: zh ? '模型' : 'Model',
  providers: zh ? '登录' : 'Sign in',
  service: zh ? '模型服务' : 'Model service',
  providerHint: zh ? '选择服务并配置对应的 API Key' : 'Choose a service and configure its API key',
  apiKey: 'API Key',
  applyKey: zh ? '申请 API Key' : 'Get API Key',
  generation: zh ? '生成偏好' : 'Generation',
  effort: zh ? '思考强度' : 'Thinking effort',
  effortHint: zh ? '更高强度通常更慢，也会消耗更多 Token' : 'Higher effort is slower and uses more tokens',
  compaction: zh ? '压缩阈值' : 'Compaction threshold',
  save: zh ? '保存配置' : 'Save settings',
  saved: zh ? '已保存' : 'Saved',
  effortNone: zh ? '关闭' : 'Off',
  effortLow: zh ? '低' : 'Low',
  effortHigh: zh ? '高' : 'High',
  effortMax: zh ? '最高' : 'Max',
  configured: zh ? '已登录' : 'Signed in',
  notConfigured: zh ? '未登录' : 'Not signed in',
  modelKeyMissing: zh ? '当前模型还没有 API Key，请到「登录」里配置' : 'No API key for this model yet. Configure one in Sign in.',
  webDeepSeek: zh ? '联网：DeepSeek 搜索与网页读取' : 'Web: DeepSeek search and reader',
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
  usageLoading: zh ? '读取中…' : 'Loading…',
  usageEmpty: zh ? '保存 API Key 后显示' : 'Save an API key to see it',
  usageError: zh ? '获取失败，点击重试' : 'Could not load. Tap to retry',
  refreshUsage: zh ? '刷新用量' : 'Refresh usage',
  usageRolling: zh ? '5 小时' : '5-hour',
  usageWeekly: zh ? '每周' : 'Weekly',
  usageMonthly: zh ? '每月' : 'Monthly',
  usageLimited: zh ? '已达上限' : 'Limit reached',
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
export const FALLBACK_PROVIDER: ModelProvider = {
  id: 'deepseek',
  name: 'DeepSeek',
  model: 'deepseek-flash',
  contextWindow: 1_000_000,
  efforts: ['none', 'low', 'high', 'max'],
  defaultEffort: 'high',
  capabilities: { web: 'deepseek', speech: true, balance: true, usage: false },
}
export const tokenLabel = (value: number) => value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`
export const formatResetTime = (value: string) => {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return value
  return date.toLocaleString(zh ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
export const wallpaperName = (wallpaper: ChatWallpaper) => typeof wallpaper === 'string'
  ? LABELS[`wallpaper${wallpaper[0].toUpperCase()}${wallpaper.slice(1)}` as keyof typeof LABELS]
  : LABELS.wallpaperImage

export type BalanceState = { status: 'idle' | 'loading' | 'empty' | 'error' } | { status: 'ready'; value: ModelBalance }
export type UsageState = { status: 'idle' | 'loading' | 'empty' | 'error' } | { status: 'ready'; value: ModelUsage }

export async function readBalance(provider: ProviderId): Promise<BalanceState> {
  if (!settings.get().apiKeys?.[provider]) return { status: 'empty' }
  try {
    return { status: 'ready', value: await settings.balance(provider) }
  } catch {
    return { status: 'error' }
  }
}

export async function readUsage(provider: ProviderId): Promise<UsageState> {
  if (!settings.get().apiKeys?.[provider]) return { status: 'empty' }
  try {
    return { status: 'ready', value: await settings.usage(provider) }
  } catch {
    return { status: 'error' }
  }
}

export function loadSettings(): SettingsData {
  try {
    const data = settings.get()
    return { ...data, apiKeys: data.apiKeys ?? {} }
  } catch {
    return { provider: 'deepseek', apiKeys: {}, reasoningEffort: 'high', compactionPercent: 50, wallpaper: 'default' }
  }
}

