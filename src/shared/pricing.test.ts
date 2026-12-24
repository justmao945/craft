import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { addCost, cacheHitRate, costParts, formatMoney, isPeakWindow, modelCost, webRequestCost } from './pricing.ts'
import type { CostSummary } from './pricing.ts'

// Beijing is UTC+8. 2026-12-21 is Monday; 2026-12-20 is Sunday.
const beijingMonday = (hour: number, minute = 0) => Date.UTC(2026, 11, 21, hour - 8, minute)
const beijingSunday = (hour: number, minute = 0) => Date.UTC(2026, 11, 20, hour - 8, minute)

describe('provider pricing', () => {
  it('identifies peak and off-peak Beijing windows', () => {
    assert.equal(isPeakWindow(beijingMonday(8, 59)), false)
    assert.equal(isPeakWindow(beijingMonday(9, 0)), true)
    assert.equal(isPeakWindow(beijingMonday(11, 59)), true)
    assert.equal(isPeakWindow(beijingMonday(12, 0)), false)
    assert.equal(isPeakWindow(beijingMonday(14, 0)), true)
    assert.equal(isPeakWindow(beijingMonday(17, 59)), true)
    assert.equal(isPeakWindow(beijingMonday(18, 0)), false)
    assert.equal(isPeakWindow(beijingSunday(10, 0)), false)
  })

  it('charges DeepSeek CNY prices at peak and off-peak rates for its model', () => {
    const offPeak = modelCost('deepseek', 'deepseek-flash', { promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000 }, beijingSunday(18))
    assert.ok(offPeak)
    // 0.8M * 0.02 + 0.2M * 1 + 0.1M * 4 = 0.016 + 0.2 + 0.4
    assert.equal(offPeak.currency, 'CNY')
    assert.ok(Math.abs(offPeak.amount - 0.616) < 1e-9)
    const peak = modelCost('deepseek', 'deepseek-flash', { promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000 }, beijingMonday(10))
    assert.ok(peak)
    assert.ok(Math.abs(peak.amount - 1.232) < 1e-9)
  })

  it('charges OpenCode Go USD prices per model with its peak multiplier', () => {
    const offPeak = modelCost('opencode-go', 'deepseek-v4.1-flash', { promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000 }, beijingSunday(18))
    assert.ok(offPeak)
    // 0.8M * 0.003 + 0.2M * 0.15 + 0.1M * 0.6 = 0.0024 + 0.03 + 0.06
    assert.equal(offPeak.currency, 'USD')
    assert.ok(Math.abs(offPeak.amount - 0.0924) < 1e-12)
    const peak = modelCost('opencode-go', 'deepseek-v4.1-flash', { promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000 }, beijingMonday(10))
    assert.ok(peak)
    assert.ok(Math.abs(peak.amount - 0.1848) < 1e-12)
  })

  it('never invents per-token prices for Kimi Code subscription models', () => {
    const charge = { promptTokens: 1_000_000, cacheHitTokens: 0, completionTokens: 1_000_000 }
    assert.equal(modelCost('kimi-code', 'k3.1-pro', charge), undefined)
    assert.equal(modelCost('kimi-code', 'k3.2-flash', charge), undefined)
    assert.equal(webRequestCost('kimi-code', 'k3.1-pro', 2), undefined)
    assert.equal(modelCost('deepseek', 'unknown-model', charge), undefined)
  })

  it('bounds malformed cache counts and prices web API fees per model', () => {
    const cost = modelCost('deepseek', 'deepseek-flash', { promptTokens: 100, cacheHitTokens: 500, completionTokens: -10 }, beijingSunday(20))
    assert.ok(cost)
    assert.ok(Math.abs(cost.amount - 0.000002) < 1e-12)
    assert.deepEqual(webRequestCost('deepseek', 'deepseek-flash', 2), { amount: 0.01, currency: 'CNY' })
    assert.deepEqual(webRequestCost('opencode-go', 'deepseek-v4.1-flash', 2), { amount: 0, currency: 'USD' })
    assert.equal(cacheHitRate(750, 1000), 75)
    assert.equal(cacheHitRate(0, 0), 0)
  })

  it('keeps mixed currencies separate and marks unpriced usage unavailable', () => {
    const summary: CostSummary = {}
    addCost(summary, modelCost('deepseek', 'deepseek-flash', { promptTokens: 1_000_000, cacheHitTokens: 0, completionTokens: 0 }, beijingSunday(20)))
    addCost(summary, modelCost('opencode-go', 'deepseek-v4.1-flash', { promptTokens: 1_000_000, cacheHitTokens: 0, completionTokens: 0 }, beijingSunday(20)))
    assert.equal(summary.cost, undefined)
    assert.equal(summary.currency, undefined)
    assert.deepEqual(summary.costs, { CNY: 1, USD: 0.15 })
    assert.deepEqual(costParts(summary), [
      { amount: 1, currency: 'CNY' },
      { amount: 0.15, currency: 'USD' },
    ])
    addCost(summary, modelCost('kimi-code', 'k3.1-pro', { promptTokens: 100, cacheHitTokens: 0, completionTokens: 100 }, beijingSunday(20)))
    assert.equal(summary.costUnavailable, true)
    assert.deepEqual(summary.costs, { CNY: 1, USD: 0.15 })
  })

  it('collapses a single-currency turn into cost/currency for legacy consumers', () => {
    const summary: CostSummary = {}
    addCost(summary, { amount: 0.02, currency: 'USD' })
    addCost(summary, { amount: 0.03, currency: 'USD' })
    assert.equal(summary.cost, 0.05)
    assert.equal(summary.currency, 'USD')
    assert.deepEqual(summary.costs, { USD: 0.05 })
  })

  it('formats CNY and USD with useful precision', () => {
    assert.equal(formatMoney(0), '¥0')
    assert.equal(formatMoney(1.234), '¥1.23')
    assert.equal(formatMoney(0.0456), '¥0.046')
    assert.equal(formatMoney(0.00045), '¥0.0005')
    assert.equal(formatMoney(0, 'USD'), '$0')
    assert.equal(formatMoney(0.0123, 'USD'), '$0.012')
    assert.equal(formatMoney(2.5, 'USD'), '$2.50')
  })
})
