/** UI language follows the system; every user-visible string lives here in both languages. */
export const isZh = (navigator.language ?? 'en').toLowerCase().startsWith('zh')
export const locale = isZh ? 'zh-CN' : 'en'

const dict = {
  title: ['定时任务', 'Scheduled tasks'],
  refresh: ['刷新', 'Refresh'],
  refreshing: ['正在刷新…', 'Refreshing…'],
  count: ['{count} 个任务', '{count} tasks'],
  updated: ['更新于 {time}', 'Updated {time}'],
  emptyTitle: ['还没有定时任务', 'No scheduled tasks yet'],
  emptyHint: ['对 Craft 说「每天早上 8 点提醒我喝水」，任务和运行结果就会出现在这里。', 'Ask Craft to remind you or run something at a set time, and its tasks and results show up here.'],
  errorTitle: ['无法读取定时任务', "Couldn't read scheduled tasks"],
  retry: ['重试', 'Retry'],
  kindReminder: ['提醒', 'Reminder'],
  kindAgent: ['任务', 'Task'],
  statusScheduled: ['已排期', 'Scheduled'],
  statusCompleted: ['已完成', 'Completed'],
  statusFailed: ['失败', 'Failed'],
  nextRun: ['下次 {time}', 'Next {time}'],
  finished: ['已结束', 'Finished'],
  repeats: ['每 {minutes} 分钟重复', 'Repeats every {minutes} min'],
  lastRun: ['最近一次 · {time}', 'Last run · {time}'],
  neverRun: ['还没有运行过', 'No runs yet'],
  showMore: ['展开全文', 'Show all'],
  showLess: ['收起', 'Show less'],
} as const satisfies Record<string, readonly [string, string]>

export const t = (key: keyof typeof dict, vars: Record<string, string> = {}) => {
  let text: string = dict[key][isZh ? 0 : 1]
  for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, value)
  return text
}
