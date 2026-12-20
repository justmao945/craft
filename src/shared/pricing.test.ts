import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatCny, isDeepSeekPeak, modelCostCny, WEB_REQUEST_COST_CNY, webRequestCostCny, cacheHitRate } from './pricing.ts'

// Beijing is UTC+8. 2026-12-21 is Monday; 2026-12-20 is Sunday.
const beijingMonday = (hour: number, minute = 0) => Date.UTC(2026, 11, 21, hour - 8, minute)
const beijingSunday = (hour: number, minute = 0) => Date.UTC(2026, 11, 20, hour - 8, minute)

describe('DeepSeek Flash pricing', () => {
  it('identifies peak and off-peak Beijing windows', () => {
    assert.equal(isDeepSeekPeak(beijingMonday(8, 59)), false)
    assert.equal(isDeepSeekPeak(beijingMonday(9, 0)), true)
    assert.equal(isDeepSeekPeak(beijingMonday(11, 59)), true)
    assert.equal(isDeepSeekPeak(beijingMonday(12, 0)), false)
    assert.equal(isDeepSeekPeak(beijingMonday(14, 0)), true)
    assert.equal(isDeepSeekPeak(beijingMonday(17, 59)), true)
    assert.equal(isDeepSeekPeak(beijingMonday(18, 0)), false)
    assert.equal(isDeepSeekPeak(beijingSunday(10, 0)), false)
  })

  it('charges cache hits, misses and output at peak and off-peak rates', () => {
    const offPeak = modelCostCny({ promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000 }, beijingSunday(18))
    // 0.8M * 0.02 + 0.2M * 1 + 0.1M * 4 = 0.016 + 0.2 + 0.4
    assert.ok(Math.abs(offPeak - 0.616) < 1e-9)
    const peak = modelCostCny({ promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000 }, beijingMonday(10))
    assert.ok(Math.abs(peak - 1.232) < 1e-9)
  })

  it('bounds malformed cache counts and adds web API fees', () => {
    const cost = modelCostCny({ promptTokens: 100, cacheHitTokens: 500, completionTokens: -10 }, beijingSunday(20))
    assert.ok(Math.abs(cost - 0.000002) < 1e-12)
    assert.equal(webRequestCostCny(2), WEB_REQUEST_COST_CNY * 2)
    assert.equal(cacheHitRate(750, 1000), 75)
    assert.equal(cacheHitRate(0, 0), 0)
  })

  it('formats CNY with useful precision', () => {
    assert.equal(formatCny(0), '¥0')
    assert.equal(formatCny(1.234), '¥1.23')
    assert.equal(formatCny(0.0456), '¥0.046')
    assert.equal(formatCny(0.00045), '¥0.0005')
  })
})
