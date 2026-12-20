/** DeepSeek Flash list prices in CNY per million tokens; peak windows follow Beijing time. */
export const DEEPSEEK_FLASH_PRICING = {
  /** Beijing Mon-Fri 09:00-12:00 and 14:00-18:00 (public holidays are not tracked here). */
  peak: { cacheHit: 0.04, cacheMiss: 2, output: 8 },
  offPeak: { cacheHit: 0.02, cacheMiss: 1, output: 4 },
} as const

/** Direct Search/Fetch API requests cost 5 CNY per 1,000 successful calls. */
export const WEB_REQUEST_COST_CNY = 0.005

export interface ModelCharge {
  promptTokens: number
  cacheHitTokens: number
  completionTokens: number
}

/** True inside the provider's peak billing window. */
export function isDeepSeekPeak(at = Date.now()): boolean {
  const beijing = new Date(at + 8 * 60 * 60 * 1000)
  const day = beijing.getUTCDay()
  if (day === 0 || day === 6) return false
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
  return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
}

/** Model token cost for one request at the provider's applicable peak/off-peak rate. */
export function modelCostCny(charge: ModelCharge, at = Date.now()): number {
  const rates = isDeepSeekPeak(at) ? DEEPSEEK_FLASH_PRICING.peak : DEEPSEEK_FLASH_PRICING.offPeak
  const prompt = Math.max(0, charge.promptTokens)
  const hit = Math.max(0, Math.min(charge.cacheHitTokens, prompt))
  const miss = Math.max(0, prompt - hit)
  const output = Math.max(0, charge.completionTokens)
  return (hit * rates.cacheHit + miss * rates.cacheMiss + output * rates.output) / 1_000_000
}

export function webRequestCostCny(count = 1): number {
  return Math.max(0, count) * WEB_REQUEST_COST_CNY
}

/** Cached share of prompt tokens as a 0-100 percentage. */
export function cacheHitRate(cacheTokens: number, promptTokens: number): number {
  if (!(promptTokens > 0)) return 0
  return Math.max(0, Math.min(100, cacheTokens / promptTokens * 100))
}

/** Compact CNY text with enough precision for sub-cent requests. */
export function formatCny(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return '¥0'
  if (cost >= 1) return `¥${(Math.round(cost * 100) / 100).toFixed(2)}`
  if (cost >= 0.01) return `¥${(Math.round(cost * 1000) / 1000).toFixed(3)}`
  return `¥${(Math.round(cost * 10000) / 10000).toFixed(4)}`
}
