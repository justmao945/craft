import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { OutputRateAccumulator, sanitizeOutputRate } from './outputRate.ts'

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
})
