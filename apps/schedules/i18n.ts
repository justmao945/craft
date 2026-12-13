/** UI language follows the system; every user-visible string lives here in both languages. */
export const isZh = (navigator.language ?? 'en').toLowerCase().startsWith('zh')
export const locale = isZh ? 'zh-CN' : 'en'

const dict = {
  title: ['定时任务', 'Scheduled tasks'],
  loading: ['正在读取任务…', 'Loading tasks…'],
  refresh: ['刷新', 'Refresh'],
  refreshing: ['正在刷新…', 'Refreshing…'],
  summary: ['{upcoming} 个待运行 · {finished} 个已结束', '{upcoming} upcoming · {finished} finished'],
  emptyTitle: ['还没有定时任务', 'No scheduled tasks yet'],
  emptyHint: ['对 Craft 说「每天早上 8 点提醒我喝水」，任务和每次运行的结果就会出现在这里。', 'Ask Craft to remind you or run something at a set time; tasks and their latest result show up here.'],
  errorTitle: ['无法读取定时任务', "Couldn't read scheduled tasks"],
  retry: ['重试', 'Retry'],
  sectionUpcoming: ['待运行', 'Upcoming'],
  sectionHistory: ['历史', 'History'],
  kindReminder: ['提醒', 'Reminder'],
  kindAgent: ['任务', 'Task'],
  statusScheduled: ['已排期', 'Scheduled'],
  statusCompleted: ['已完成', 'Completed'],
  statusFailed: ['需要留意', 'Needs attention'],
  today: ['今天', 'today'],
  tomorrow: ['明天', 'tomorrow'],
  nextRunLabel: ['下次运行', 'Next run'],
  lastRunLabel: ['上次运行', 'Last run'],
  finished: ['已结束', 'Finished'],
  everyHour: ['每小时', 'Hourly'],
  everyHours: ['每 {value} 小时', 'Every {value} hours'],
  everyDay: ['每天', 'Daily'],
  everyDays: ['每 {value} 天', 'Every {value} days'],
  everyMonth: ['每月', 'Monthly'],
  everyMonths: ['每 {value} 个月', 'Every {value} months'],
  everyMinutes: ['每 {minutes} 分钟', 'Every {minutes} min'],
  lastResult: ['最近结果', 'Latest result'],
  errorResult: ['最近错误', 'Latest error'],
  showMore: ['查看全文', 'Show all'],
  showLess: ['收起', 'Show less'],
  waitingFirstRun: ['等待首次运行', 'Waiting for its first run'],
  noRunRecord: ['还没有运行记录', 'No runs yet'],
} as const satisfies Record<string, readonly [string, string]>

export const t = (key: keyof typeof dict, vars: Record<string, string> = {}) => {
  let text: string = dict[key][isZh ? 0 : 1]
  for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, value)
  return text
}
