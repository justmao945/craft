import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseModelUsage } from './modelUsage.ts'

describe('provider usage limits', () => {
  it('maps rolling, weekly and monthly meters', () => {
    const usage = parseModelUsage({
      usage: {
        rolling: { status: 'ok', percent: 30, resetsAt: '2026-11-21T15:00:00.000Z' },
        weekly: { status: 'rate-limited', percent: 100, resetsAt: '2026-11-23T00:00:00.000Z' },
        monthly: { status: 'ok', percent: 50, resetsAt: '2026-12-01T00:00:00.000Z' },
      },
    })
    assert.deepEqual(usage.limits, [
      { id: 'rolling', status: 'ok', percent: 30, resetsAt: '2026-11-21T15:00:00.000Z' },
      { id: 'weekly', status: 'rate-limited', percent: 100, resetsAt: '2026-11-23T00:00:00.000Z' },
      { id: 'monthly', status: 'ok', percent: 50, resetsAt: '2026-12-01T00:00:00.000Z' },
    ])
  })

  it('rejects missing meters and out-of-range percentages', () => {
    assert.throws(() => parseModelUsage({ usage: { rolling: { status: 'ok', percent: 1, resetsAt: 'x' } } }), /invalid usage limits/)
    assert.throws(() => parseModelUsage({
      usage: {
        rolling: { status: 'ok', percent: 101, resetsAt: 'x' },
        weekly: { status: 'ok', percent: 0, resetsAt: 'x' },
        monthly: { status: 'ok', percent: 0, resetsAt: 'x' },
      },
    }), /invalid usage limits/)
    assert.throws(() => parseModelUsage(null), /invalid usage limits/)
  })
})
