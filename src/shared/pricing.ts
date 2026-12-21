import { providerInfo } from './providers.ts'
import type { CostCurrency, ProviderId } from './providers.ts'

export interface ModelCharge {
  promptTokens: number
  cacheHitTokens: number
  completionTokens: number
}

export interface Money {
  amount: number
  currency: CostCurrency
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

/** Model token cost for one request at the provider's list prices and applicable peak rate. */
export function modelCost(providerId: ProviderId, charge: ModelCharge, at = Date.now()): Money {
  const pricing = providerInfo(providerId).pricing
  const multiplier = isPeakWindow(at) ? pricing.peakMultiplier : 1
  const prompt = Math.max(0, charge.promptTokens)
  const hit = Math.max(0, Math.min(charge.cacheHitTokens, prompt))
  const miss = Math.max(0, prompt - hit)
  const output = Math.max(0, charge.completionTokens)
  const amount = (hit * pricing.cacheHit + miss * pricing.cacheMiss + output * pricing.output) * multiplier / 1_000_000
  return { amount, currency: pricing.currency }
}

/** Fee for `count` direct provider web API requests; the public fallback has no direct fee. */
export function webRequestCost(providerId: ProviderId, count = 1): Money {
  const pricing = providerInfo(providerId).pricing
  return { amount: Math.max(0, count) * pricing.webRequestFee, currency: pricing.currency }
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
