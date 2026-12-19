export type ScheduleKind = 'reminder' | 'agent'
export type ScheduleUnit = '' | 'hours' | 'days' | 'months'

/** One durable scheduled task as the device stores it, with the outcome of its latest run. */
export interface ScheduleTask {
  id: string
  title: string
  brief: string
  kind: ScheduleKind
  runAt: number
  nextRunAt: number
  /** 0 for a one-shot task. */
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
