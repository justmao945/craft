import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { taskUsageOf, taskUsageRecord, taskUsageView } from './taskUsage.ts'

const done = {
  id: 'done',
  startedAt: 1,
  finishedAt: 2,
  input: 100,
  output: 20,
  cache: 50,
  requests: 3,
  cost: 0.1,
  outputRate: 12.5,
}

describe('development task usage', () => {
  it('keeps live usage out of history and exposes it as the current task', () => {
    const usage = taskUsageOf({
      startedAt: 10,
      busy: true,
      liveTaskUsage: { input: 50, output: 10, cache: 25, requests: 1, cost: 0.02, outputRate: 8 },
      taskRecords: [done],
    })
    assert.equal(usage.taskUsage?.startedAt, 10)
    assert.equal(usage.taskUsage?.finishedAt, undefined)
    assert.equal(usage.taskUsage?.cacheRate, 50)
    assert.equal(usage.taskUsage?.requests, 1)
    assert.equal(usage.taskUsage?.input, 50)
    assert.equal(usage.taskUsage?.output, 10)
    assert.equal(usage.taskUsage?.cost, 0.02)
    assert.equal(usage.taskUsage?.outputRate, 8)
    assert.deepEqual(usage.taskHistory?.map((record) => record.id), ['done'])
    assert.equal(usage.taskHistory?.[0].outputRate, 12.5)
  })

  it('returns history newest first and uses the latest finished task when idle', () => {
    const usage = taskUsageOf({
      startedAt: 99,
      busy: false,
      taskRecords: [
        { ...done, id: 'older', startedAt: 1, finishedAt: 2, outputRate: 3 },
        { ...done, id: 'newer', startedAt: 5, finishedAt: 8, outputRate: 12.5 },
      ],
    })
    assert.deepEqual(usage.taskHistory?.map((record) => record.id), ['newer', 'older'])
    assert.equal(usage.taskUsage?.id, 'newer')
    assert.equal(usage.taskUsage?.outputRate, 12.5)
    assert.equal(usage.taskUsage?.finishedAt, 8)
  })

  it('creates an honest zeroed current placeholder while busy before the first round reports', () => {
    const usage = taskUsageOf({
      startedAt: 100,
      busy: true,
      taskRecords: [done],
    })
    assert.equal(usage.taskUsage?.startedAt, 100)
    assert.equal(usage.taskUsage?.finishedAt, undefined)
    assert.equal(usage.taskUsage?.input, 0)
    assert.equal(usage.taskUsage?.output, 0)
    assert.equal(usage.taskUsage?.cache, 0)
    assert.equal(usage.taskUsage?.cacheRate, 0)
    assert.equal(usage.taskUsage?.requests, 0)
    assert.equal(usage.taskUsage?.cost, 0)
    assert.equal('outputRate' in (usage.taskUsage ?? {}), false)
    assert.deepEqual(usage.taskHistory?.map((record) => record.id), ['done'])
  })

  it('omits usage when idle without history and omits missing or invalid rates', () => {
    assert.deepEqual(taskUsageOf({ startedAt: 1, busy: false, taskRecords: [] }), { taskUsage: undefined, taskHistory: undefined })
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -5]) {
      const view = taskUsageView({ startedAt: 1, input: 1, output: 1, cache: 0, outputRate: bad })
      assert.equal('outputRate' in view, false)
    }
    const usage = taskUsageOf({
      startedAt: 5,
      busy: true,
      taskRecords: [],
      liveTaskUsage: { input: 1, output: 1, cache: 0, requests: 1, cost: 0, outputRate: Number.NaN },
    })
    assert.equal('outputRate' in (usage.taskUsage ?? {}), false)
    assert.equal(usage.taskHistory, undefined)
  })

  it('keeps mixed currencies separate and preserves known costs when some fees are unpriced', () => {
    const mixed = taskUsageView({
      startedAt: 1,
      finishedAt: 2,
      input: 100,
      output: 20,
      cache: 10,
      requests: 2,
      costs: { CNY: 0.12, USD: 0.03 },
    })
    assert.equal(mixed.cost, undefined)
    assert.equal(mixed.currency, undefined)
    assert.deepEqual(mixed.costs, { CNY: 0.12, USD: 0.03 })

    const unpriced = taskUsageView({
      ...done,
      cost: undefined,
      costUnavailable: true,
    })
    assert.equal(unpriced.cost, undefined)
    assert.equal(unpriced.costUnavailable, true)
    const usage = taskUsageOf({
      startedAt: 1,
      busy: false,
      taskRecords: [{
        id: 'kimi',
        startedAt: 1,
        finishedAt: 2,
        input: 100,
        output: 20,
        cache: 0,
        requests: 1,
        costUnavailable: true,
      }],
    })
    assert.equal(usage.taskUsage?.cost, undefined)
    assert.equal(usage.taskUsage?.costUnavailable, true)
  })

  it('shows live estimates and real context only on the running task, never on history', () => {
    const usage = taskUsageOf({
      startedAt: 10,
      busy: true,
      liveTaskUsage: {
        input: 50, output: 10, cache: 25, requests: 1, cost: 0.02,
        context: 12_345, outputRate: 80, liveOutputRate: 42.5,
      },
      taskRecords: [{ ...done, context: 9_000 }],
    })
    assert.equal(usage.taskUsage?.context, 12_345)
    assert.equal(usage.taskUsage?.outputRate, 80)
    assert.equal(usage.taskUsage?.liveOutputRate, 42.5)
    assert.equal(usage.taskHistory?.[0].context, 9_000)
    assert.equal('liveOutputRate' in (usage.taskHistory?.[0] ?? {}), false)
  })

  it('drops invalid context and live estimates and keeps only real values in finished records', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -3]) {
      const view = taskUsageView({ startedAt: 1, input: 1, output: 1, cache: 0, context: bad, liveOutputRate: bad })
      assert.equal('context' in view, false)
      assert.equal('liveOutputRate' in view, false)
    }
    const record = taskUsageRecord({
      input: 100, output: 20, cache: 50, requests: 2, context: 12_345,
      outputRate: 80, liveOutputRate: 42.5, cost: 0.1,
    }, 1000, 5000, false)
    assert.equal(record.context, 12_345)
    assert.equal(record.outputRate, 80)
    assert.equal('liveOutputRate' in record, false)
    assert.equal(record.failed, undefined)
    const failed = taskUsageRecord({ input: 10, output: 5, cache: 0, requests: 1 }, 1, 2, true)
    assert.equal(failed.failed, true)
    assert.equal('outputRate' in failed, false)
    assert.equal('context' in failed, false)
  })
})
