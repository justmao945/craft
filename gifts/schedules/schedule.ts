/** What the host returns for the schedules Gift: the rows and its clock. */
export interface ScheduleTask {
  id: string
  title: string
  brief: string
  kind: 'reminder' | 'agent'
  runAt: number
  nextRunAt: number
  intervalMinutes: number
  enabled: boolean
  status: 'scheduled' | 'completed' | 'failed'
  createdAt: number
  lastRunAt: number
  lastResult: string
  lastError: string
}

export const formatClock = (ts: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts))

/** A moment in words: today's clock alone, a date and time otherwise. */
export const formatTime = (ts: number, now: number, locale: string): string => {
  const date = new Date(ts)
  const current = new Date(now)
  if (date.getFullYear() !== current.getFullYear()) {
    return `${new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(date)} ${formatClock(ts, locale)}`
  }
  if (date.toDateString() === current.toDateString()) {
    return `${locale.startsWith('zh') ? '今天' : 'today'} ${formatClock(ts, locale)}`
  }
  const monthDay = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date)
  return `${monthDay} ${formatClock(ts, locale)}`
}
