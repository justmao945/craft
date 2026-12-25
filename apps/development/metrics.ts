import type { DevelopmentModel, DevelopmentProject, DevelopmentTaskUsage } from '@craft/sdk'
import { LABELS, ZH } from './labels'

export interface ElapsedTiming {
  startedAt: number
  finishedAt?: number
  ticking: boolean
}

export function elapsedValue(timing: ElapsedTiming, now?: number): string {
  if (timing.ticking) {
    const end = now ?? Date.now()
    return formatElapsed(end - timing.startedAt)
  }
  const end = timing.finishedAt ?? timing.startedAt
  return formatElapsed(end - timing.startedAt)
}

export function stateLabel(project: DevelopmentProject): string {
  if (project.completed) return LABELS.completed
  if (project.state === 'running') return LABELS.running
  if (project.state === 'queued') return project.queued ? `${LABELS.queued} · ${project.queued}` : LABELS.queued
  return LABELS.idle
}

export function stateClass(project: DevelopmentProject): string {
  return project.completed ? 'completed' : project.state
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')
  const rest = String(seconds % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`
}

export function formatMoney(cost: number, currency?: 'CNY' | 'USD'): string {
  const symbol = currency === 'USD' ? '$' : '¥'
  if (!Number.isFinite(cost) || cost <= 0) return `${symbol}0`
  if (cost >= 1) return `${symbol}${(Math.round(cost * 100) / 100).toFixed(2)}`
  if (cost >= 0.01) return `${symbol}${(Math.round(cost * 1000) / 1000).toFixed(3)}`
  return `${symbol}${(Math.round(cost * 10000) / 10000).toFixed(4)}`
}

/** Renders per-currency totals without ever adding CNY and USD; usages with unpriced fees are marked. */
export function formatUsageCost(usage: Pick<DevelopmentTaskUsage, 'cost' | 'currency' | 'costs' | 'costUnavailable'> | undefined): string {
  if (!usage) return '—'
  const parts: string[] = []
  const costs = usage.costs
  if (costs) {
    for (const currency of ['CNY', 'USD'] as const) {
      const amount = costs[currency]
      if (typeof amount === 'number' && Number.isFinite(amount)) parts.push(formatMoney(amount, currency))
    }
  }
  if (!parts.length && usage.cost !== undefined) parts.push(formatMoney(usage.cost, usage.currency))
  if (usage.costUnavailable) parts.push(ZH ? '含未定价费用' : 'excl. unpriced fees')
  return parts.length ? parts.join(' · ') : '—'
}

export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(count >= 100_000 ? 0 : 1)}k`
  return String(Math.round(count))
}

/** A real rate is exact; an estimate always carries ≈ in both the label and the value. */
export function formatRate(rate: number | undefined, estimated = false): string {
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return '—'
  const value = rate >= 1000
    ? `${(rate / 1000).toFixed(1)}k`
    : rate >= 100
      ? String(Math.round(rate))
      : rate.toFixed(1)
  return `${estimated ? '≈ ' : ''}${value} tok/s`
}

export interface SpeedView {
  label: string
  value: string
  estimated: boolean
}

/** Aggregate task speed: live estimates win while present; absent rates stay unavailable. */
export function speedView(project: Pick<DevelopmentProject, 'taskUsage'>): SpeedView {
  const live = project.taskUsage?.liveOutputRate
  if (typeof live === 'number' && Number.isFinite(live) && live > 0) {
    return { label: LABELS.speedEstimated, value: formatRate(live, true), estimated: true }
  }
  const real = project.taskUsage?.outputRate
  if (typeof real === 'number' && Number.isFinite(real) && real > 0) {
    return { label: LABELS.speed, value: formatRate(real, false), estimated: false }
  }
  return { label: LABELS.speed, value: '—', estimated: false }
}

export function modelLabel(model: DevelopmentModel | undefined): string {
  return model ? `${model.providerName} · ${model.modelName}` : '—'
}

export function workingTiming(project: Pick<DevelopmentProject, 'taskUsage' | 'startedAt' | 'completed' | 'state'>): ElapsedTiming | undefined {
  const usage = project.taskUsage
  if (!project.completed && project.state === 'running') {
    const startedAt = project.startedAt || usage?.startedAt || 0
    return startedAt > 0 ? { startedAt, ticking: true } : undefined
  }
  if (usage?.finishedAt !== undefined && usage.startedAt > 0) {
    return { startedAt: usage.startedAt, finishedAt: usage.finishedAt, ticking: false }
  }
  return undefined
}

const taskTimeFormat = new Intl.DateTimeFormat(ZH ? 'zh-CN' : 'en-US', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

export function formatTaskTime(time: number): string {
  return taskTimeFormat.format(time)
}

export function progressOf(todos: DevelopmentProject['todos']): { total: number; done: number; percent: number } {
  const total = todos.length
  const done = todos.filter((item) => item.status === 'completed').length
  return { total, done, percent: total > 0 ? Math.round(done / total * 100) : 0 }
}

export function toneOf(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) | 0
  return Math.abs(hash) % 5
}

/** Animated dots replace a trailing ellipsis so an activity row has one clean cadence. */
export function stripEllipsis(text: string): string {
  return text.replace(/(?:…|\.\.\.)$/, '')
}
