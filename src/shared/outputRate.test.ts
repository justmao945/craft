import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { estimateOutputTokens, LIVE_RATE_MIN_MS, OutputRateAccumulator, sanitizeOutputRate } from './outputRate.ts'

const close = (actual: number | undefined, expected: number) => {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${actual} should be ${expected}`)
}

describe('model output rate', () => {
  it('accumulates provider tokens over cumulative measured generation time', () => {
    const accumulator = new OutputRateAccumulator()
    assert.equal(accumulator.add(100, 1000), 100)
    // 1000 tokens over 4 seconds, not the average of the two per-round rates.
    assert.equal(accumulator.add(900, 3000), 250)
  })

  it('ignores unmeasured rounds and never fabricates a zero rate', () => {
    const accumulator = new OutputRateAccumulator()
    assert.equal(accumulator.add(50, undefined), undefined)
    assert.equal(accumulator.add(0, 500), undefined)
    assert.equal(accumulator.add(50, 0), undefined)
    assert.equal(accumulator.add(Number.NaN, 500), undefined)
    assert.equal(accumulator.add(100, 2000), 50)
    assert.equal(accumulator.add(80, 0), 50, 'a later unmeasured round keeps the last valid rate')

    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '12', null, undefined]) {
      assert.equal(sanitizeOutputRate(bad), undefined)
    }
    assert.equal(sanitizeOutputRate(42), 42)
  })

  it('estimates text tokens cheaply by script without claiming exact provider counts', () => {
    assert.equal(estimateOutputTokens(''), 0)
    assert.equal(estimateOutputTokens('abcd'), 1)
    assert.equal(estimateOutputTokens('中文'), 1.3)
    assert.equal(estimateOutputTokens('中ab'), 1.15)
    assert.equal(estimateOutputTokens('é'), 0.5)
    // Re-estimating split fragments is additive, so stream chunk boundaries do not change totals.
    assert.equal(estimateOutputTokens('你好') + estimateOutputTokens('world'), estimateOutputTokens('你好world'))
  })

  it('shows a live estimate only after the minimum window and calibrates to real usage', () => {
    const accumulator = new OutputRateAccumulator()
    const id = accumulator.beginLive()
    accumulator.addLive(id, 10, 1000)
    assert.equal(LIVE_RATE_MIN_MS, 250)
    assert.deepEqual(accumulator.liveView(1000 + LIVE_RATE_MIN_MS - 1), { estimated: false })

    accumulator.addLive(id, 40, 1300)
    const live = accumulator.liveView(1300)
    assert.equal(live.estimated, true)
    close(live.rate, 50 / 0.3)

    // Provider usage arrives: 80 real tokens in 2s replaces the 50-token estimate.
    const rate = accumulator.completeLive(id, 80, 2000)
    assert.equal(rate, 40)
    assert.deepEqual(accumulator.liveView(2000), { rate: 40, estimated: false })
  })

  it('discards a retry attempt estimate, uncalibrated failures, and keeps completed real rounds', () => {
    const accumulator = new OutputRateAccumulator()
    const id = accumulator.beginLive()
    accumulator.addLive(id, 100, 0)
    assert.equal(accumulator.liveView(1000).estimated, true)

    accumulator.resetLive(id)
    assert.deepEqual(accumulator.liveView(1000), { estimated: false })
    accumulator.addLive(id, 5, 1000)
    const retried = accumulator.liveView(1400)
    assert.equal(retried.estimated, true)
    close(retried.rate, 12.5)

    accumulator.endLive(id)
    assert.deepEqual(accumulator.liveView(1400), { estimated: false })
    accumulator.addLive(id, 20, 1500)
    assert.deepEqual(accumulator.liveView(2000), { estimated: false }, 'ended streams reject late chunks')

    accumulator.add(100, 1000)
    const failedId = accumulator.beginLive()
    accumulator.addLive(failedId, 50, 2000)
    accumulator.endLive(failedId)
    assert.deepEqual(accumulator.liveView(3000), { rate: 100, estimated: false })
    assert.equal(accumulator.completeLive(failedId, Number.NaN, 500), 100)
  })

  it('aggregates completed rounds and parallel active streams as one cumulative rate', () => {
    const accumulator = new OutputRateAccumulator()
    assert.equal(accumulator.add(100, 1000), 100)
    const first = accumulator.beginLive()
    const second = accumulator.beginLive()
    accumulator.addLive(first, 20, 5000)
    accumulator.addLive(second, 10, 5500)

    // (100 + 20 + 10) estimated tokens / (1000 + 1000 + 500) ms = 52 tok/s.
    const parallel = accumulator.liveView(6000)
    assert.equal(parallel.estimated, true)
    close(parallel.rate, 52)

    accumulator.completeLive(first, 30, 1000)
    const afterFirst = accumulator.liveView(6000)
    assert.equal(afterFirst.estimated, true)
    close(afterFirst.rate, 140 / 2.5)

    const calibrated = accumulator.completeLive(second, 15, 1000)
    assert.equal(calibrated, 145 / 3)
    assert.deepEqual(accumulator.liveView(6000), { rate: 145 / 3, estimated: false })
  })
})
