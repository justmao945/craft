import { t } from './i18n'

/** What the host returns for the schedules App: the rows and its clock. */
export interface ScheduleTask {
  id: string
  title: string
  brief: string
  kind: 'reminder' | 'agent'
  runAt: number
  nextRunAt: number
  intervalMinutes: number
  intervalValue: number
  intervalUnit: string
  enabled: boolean
  status: 'scheduled' | 'completed' | 'failed'
  createdAt: number
  lastRunAt: number
  lastResult: string
  lastError: string
}

export const formatClock = (ts: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts))

/** A moment in words: today/tomorrow by name, a date and time otherwise. */
export const formatTime = (ts: number, now: number, locale: string): string => {
  const date = new Date(ts)
  const current = new Date(now)
  if (date.toDateString() === current.toDateString()) return `${t('today')} ${formatClock(ts, locale)}`
  const tomorrow = new Date(current)
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (date.toDateString() === tomorrow.toDateString()) return `${t('tomorrow')} ${formatClock(ts, locale)}`
  const day = new Intl.DateTimeFormat(locale, date.getFullYear() === current.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
  return `${day} ${formatClock(ts, locale)}`
}

/** The repeat cadence in words; empty for a one-shot task. */
export const repeatLabel = (task: ScheduleTask): string => {
  const value = task.intervalValue > 0 ? task.intervalValue : 0
  if (value > 0) {
    switch (task.intervalUnit) {
      case 'hours':
        return value === 1 ? t('everyHour') : t('everyHours', { value: String(value) })
      case 'days':
        return value === 1 ? t('everyDay') : t('everyDays', { value: String(value) })
      case 'months':
        return value === 1 ? t('everyMonth') : t('everyMonths', { value: String(value) })
      default:
        break
    }
  }
  const minutes = task.intervalMinutes
  if (minutes <= 0) return ''
  if (minutes % 1440 === 0) {
    const days = minutes / 1440
    return days === 1 ? t('everyDay') : t('everyDays', { value: String(days) })
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return hours === 1 ? t('everyHour') : t('everyHours', { value: String(hours) })
  }
  return t('everyMinutes', { minutes: String(minutes) })
}
