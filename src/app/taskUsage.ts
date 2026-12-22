import type { DevelopmentProject, DevelopmentTaskUsage } from '../shared/development.ts'
import type { CostCurrency } from '../shared/providers.ts'
import { sanitizeOutputRate } from '../shared/outputRate.ts'
import type { TaskUsageRecord, TokenUsage } from '../shared/types.ts'

export type TaskUsageSource = {
  id?: string
  startedAt: number
  finishedAt?: number
  input: number
  output: number
  cache: number
  requests?: number
  webRequests?: number
  cost?: number
  currency?: CostCurrency
  outputRate?: number
}

/** Cleans a task usage record for the Development App feed; missing or invalid rates stay absent. */
export function taskUsageView(source: TaskUsageSource): DevelopmentTaskUsage {
  const input = Math.max(0, source.input || 0)
  const cache = Math.min(input, Math.max(0, source.cache || 0))
  const outputRate = sanitizeOutputRate(source.outputRate)
  return {
    ...(source.id ? { id: source.id } : {}),
    startedAt: source.startedAt,
    ...(source.finishedAt !== undefined ? { finishedAt: source.finishedAt } : {}),
    input,
    output: Math.max(0, source.output || 0),
    cache,
    cacheRate: input > 0 ? cache / input * 100 : 0,
    requests: source.requests ?? 0,
    ...(source.webRequests ? { webRequests: source.webRequests } : {}),
    cost: Math.max(0, source.cost ?? 0),
    ...(source.currency ? { currency: source.currency } : {}),
    ...(outputRate !== undefined ? { outputRate } : {}),
  }
}

export interface TaskUsageConversation {
  startedAt: number
  busy?: boolean
  taskRecords: readonly TaskUsageRecord[]
  liveTaskUsage?: TokenUsage
}

/** The current task's usage (live, or a zeroed placeholder until the first round reports) and the
 *  finished task history newest first. While idle, taskUsage falls back to the latest finished task. */
export function taskUsageOf(live: TaskUsageConversation | undefined): Pick<DevelopmentProject, 'taskUsage' | 'taskHistory'> {
  if (!live) return {}
  const history = live.taskRecords.slice().reverse().map((record) => taskUsageView(record))
  const startedAt = live.startedAt || Date.now()
  const current = live.liveTaskUsage
    ? taskUsageView({ ...live.liveTaskUsage, startedAt })
    : live.busy
      ? taskUsageView({ startedAt, input: 0, output: 0, cache: 0 })
      : undefined
  return { taskUsage: current ?? history[0], taskHistory: history.length ? history : undefined }
}
