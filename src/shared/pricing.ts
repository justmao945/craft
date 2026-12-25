import { modelPricing } from './providers.ts'
import type { CostCurrency } from './providers.ts'

export interface ModelCharge {
  promptTokens: number
  cacheHitTokens: number
  completionTokens: number
}

export interface Money {
  amount: number
  currency: CostCurrency
}

/** Cost fields shared by turn usage, task records and the direct UI consumers. */
export interface CostSummary {
  /** Single-currency total, kept while all billed usage shares one currency. */
  cost?: number
  /** Currency of `cost`; absent on older records, where it is CNY. */
  currency?: CostCurrency
  /** Per-currency totals when a turn mixes providers/models with different currencies. */
  costs?: Partial<Record<CostCurrency, number>>
  /** True when some billed usage has no published price (e.g. an unpublished per-request fee). */
  costUnavailable?: boolean
}

/** True inside either provider's peak billing window: Beijing Mon-Fri 09:00-12:00 and
 *  14:00-18:00 (UTC 01:00-04:00 and 06:00-10:00). Public holidays are not tracked. */
export function isPeakWindow(at = Date.now()): boolean {
  const beijing = new Date(at + 8 * 60 * 60 * 1000)
  const day = beijing.getUTCDay()
  if (day === 0 || day === 6) return false
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
  return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
}

/** Token cost for one request at the model's list prices and applicable peak rate.
 *  Returns undefined when the model has no published per-token price. */
export function modelCost(providerId: string, modelId: string, charge: ModelCharge, at = Date.now()): Money | undefined {
  const pricing = modelPricing(providerId, modelId)
  if (!pricing) return undefined
  const multiplier = isPeakWindow(at) ? pricing.peakMultiplier : 1
  const prompt = Math.max(0, charge.promptTokens)
  const hit = Math.max(0, Math.min(charge.cacheHitTokens, prompt))
  const miss = Math.max(0, prompt - hit)
  const output = Math.max(0, charge.completionTokens)
  const amount = (hit * pricing.cacheHit + miss * pricing.cacheMiss + output * pricing.output) * multiplier / 1_000_000
  return { amount, currency: pricing.currency }
}

/** Fee for `count` direct provider web API requests; undefined when the model has no list price
 *  or the provider publishes no per-request web fee (never treated as free). */
export function webRequestCost(providerId: string, modelId: string, count = 1): Money | undefined {
  const pricing = modelPricing(providerId, modelId)
  if (!pricing || pricing.webRequestFee === undefined) return undefined
  return { amount: Math.max(0, count) * pricing.webRequestFee, currency: pricing.currency }
}

/** Adds one known cost to a summary without ever summing different currencies together. */
export function addCost(target: CostSummary, money: Money | undefined): void {
  if (!money) {
    target.costUnavailable = true
    return
  }
  const costs: Partial<Record<CostCurrency, number>> = { ...(target.costs ?? {}) }
  if (!target.costs && target.cost !== undefined && Number.isFinite(target.cost)) {
    costs[target.currency ?? 'CNY'] = Math.max(0, target.cost)
  }
  costs[money.currency] = (costs[money.currency] ?? 0) + Math.max(0, money.amount)
  target.costs = costs
  const currencies = (['CNY', 'USD'] as const).filter((currency) => typeof costs[currency] === 'number')
  if (currencies.length === 1) {
    target.cost = costs[currencies[0]] ?? 0
    target.currency = currencies[0]
  } else {
    delete target.cost
    delete target.currency
  }
}

/** Known monetary totals by currency, independent from whether some usage is unpriced. */
export function costParts(summary: CostSummary): Money[] {
  if (summary.costs) {
    const entries = (['CNY', 'USD'] as const).flatMap((currency): Money[] => {
      const amount = summary.costs?.[currency]
      return typeof amount === 'number' && Number.isFinite(amount) ? [{ amount: Math.max(0, amount), currency }] : []
    })
    if (entries.length) return entries
  }
  if (typeof summary.cost === 'number' && Number.isFinite(summary.cost)) {
    return [{ amount: Math.max(0, summary.cost), currency: summary.currency ?? 'CNY' }]
  }
  return []
}

/** Cached share of prompt tokens as a 0-100 percentage. */
export function cacheHitRate(cacheTokens: number, promptTokens: number): number {
  if (!(promptTokens > 0)) return 0
  return Math.max(0, Math.min(100, cacheTokens / promptTokens * 100))
}

/** Compact money text with enough precision for sub-cent requests. */
export function formatMoney(cost: number, currency: CostCurrency = 'CNY'): string {
  const symbol = currency === 'USD' ? '$' : '¥'
  if (!Number.isFinite(cost) || cost <= 0) return `${symbol}0`
  if (cost >= 1) return `${symbol}${(Math.round(cost * 100) / 100).toFixed(2)}`
  if (cost >= 0.01) return `${symbol}${(Math.round(cost * 1000) / 1000).toFixed(3)}`
  return `${symbol}${(Math.round(cost * 10000) / 10000).toFixed(4)}`
}
