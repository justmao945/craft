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
  costs?: Partial<Record<CostCurrency, number>>
  costUnavailable?: boolean
  context?: number
  outputRate?: number
  liveOutputRate?: number
}

/** Positive finite context size; absent when no real parent prompt usage exists yet. */
function sanitizeContext(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Cleans a task usage record for the Development App feed; missing or invalid rates stay absent. */
export function taskUsageView(source: TaskUsageSource): DevelopmentTaskUsage {
  const input = Math.max(0, source.input || 0)
  const cache = Math.min(input, Math.max(0, source.cache || 0))
  const outputRate = sanitizeOutputRate(source.outputRate)
  const liveOutputRate = sanitizeOutputRate(source.liveOutputRate)
  const context = sanitizeContext(source.context)
  const costs: Partial<Record<CostCurrency, number>> = {}
  if (source.costs) {
    for (const currency of ['CNY', 'USD'] as const) {
      const amount = source.costs[currency]
      if (typeof amount === 'number' && Number.isFinite(amount)) costs[currency] = Math.max(0, amount)
    }
  }
  const currencies = (['CNY', 'USD'] as const).filter((currency) => typeof costs[currency] === 'number')
  const rawCost = typeof source.cost === 'number' && Number.isFinite(source.cost) ? Math.max(0, source.cost) : undefined
  const cost = rawCost ?? (currencies.length === 1 ? costs[currencies[0]] : undefined)
  const currency = source.currency ?? (currencies.length === 1 ? currencies[0] : undefined)
  const hasCostFields = cost !== undefined || currencies.length > 0 || source.costUnavailable === true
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
    // A live placeholder before the first round reports is a zeroed preview; real unpriced turns
    // (subscription plans) carry costUnavailable instead of a fabricated zero price.
    ...(cost !== undefined ? { cost } : hasCostFields ? {} : { cost: 0 }),
    ...(currency ? { currency } : {}),
    ...(currencies.length ? { costs } : {}),
    ...(source.costUnavailable ? { costUnavailable: true } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(outputRate !== undefined ? { outputRate } : {}),
    ...(liveOutputRate !== undefined ? { liveOutputRate } : {}),
  }
}

/** Builds the durable history record from the live task usage. Only real provider output rate and
 *  context survive; an in-flight streaming estimate is never persisted as the task's final value. */
export function taskUsageRecord(usage: TokenUsage, startedAt: number, finishedAt: number, failed: boolean): TaskUsageRecord {
  const outputRate = sanitizeOutputRate(usage.outputRate)
  const context = sanitizeContext(usage.context)
  return {
    id: crypto.randomUUID(),
    startedAt,
    finishedAt,
    input: usage.input,
    output: usage.output,
    cache: usage.cache,
    requests: usage.requests ?? 0,
    webRequests: usage.webRequests ?? 0,
    ...(usage.cost !== undefined ? { cost: usage.cost } : {}),
    ...(usage.currency ? { currency: usage.currency } : {}),
    ...(usage.costs ? { costs: { ...usage.costs } } : {}),
    ...(usage.costUnavailable ? { costUnavailable: true } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(outputRate !== undefined ? { outputRate } : {}),
    failed: failed || undefined,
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
