import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fetchModelUsage, parseModelUsage } from './modelUsage.ts'

const KIMI_RESET_5H = '2026-09-11T18:00:00Z'
const KIMI_RESET_7D = '2026-09-17T00:00:00Z'
const KIMI_RESET_MONTH = '2026-10-01T00:00:00Z'

describe('provider usage limits', () => {
  it('maps OpenCode rolling, weekly and monthly meters', () => {
    const usage = parseModelUsage('opencode-go', {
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

  it('rejects missing OpenCode meters and out-of-range percentages', () => {
    assert.throws(() => parseModelUsage('opencode-go', {
      usage: { rolling: { status: 'ok', percent: 1, resetsAt: 'x' } },
    }), /invalid usage limits/)
    assert.throws(() => parseModelUsage('opencode-go', {
      usage: {
        rolling: { status: 'ok', percent: 101, resetsAt: 'x' },
        weekly: { status: 'ok', percent: 0, resetsAt: 'x' },
        monthly: { status: 'ok', percent: 0, resetsAt: 'x' },
      },
    }), /invalid usage limits/)
    assert.throws(() => parseModelUsage('opencode-go', {
      usage: {
        rolling: { status: 'ok', percent: Number.NaN, resetsAt: 'x' },
        weekly: { status: 'ok', percent: 0, resetsAt: 'x' },
        monthly: { status: 'ok', percent: 0, resetsAt: 'x' },
      },
    }), /invalid usage limits/)
    assert.throws(() => parseModelUsage('opencode-go', null), /invalid usage limits/)
  })

  it('maps Kimi 5h, 7d and monthly used_ratio windows to the shared ids', () => {
    const usage = parseModelUsage('kimi-code', {
      goods_version: 2,
      usages: {
        limit_5h: { used_ratio: 0.3, reset_time: KIMI_RESET_5H },
        limit_7d: { used_ratio: 0.2, reset_time: KIMI_RESET_7D },
        limit_month_total: { used_ratio: 0.4, reset_time: KIMI_RESET_MONTH },
        limit_month_code: { used_ratio: 0.25, reset_time: KIMI_RESET_MONTH },
      },
      boosterWallet: null,
    })
    assert.deepEqual(usage.limits, [
      { id: 'rolling', status: 'ok', percent: 30, resetsAt: KIMI_RESET_5H },
      { id: 'weekly', status: 'ok', percent: 20, resetsAt: KIMI_RESET_7D },
      { id: 'monthly', status: 'ok', percent: 40, resetsAt: KIMI_RESET_MONTH },
    ])
  })

  it('marks Kimi windows at 100% as rate-limited and accepts numeric strings and nano resets', () => {
    const usage = parseModelUsage('kimi-code', {
      usages: {
        limit_5h: { used_ratio: 1, reset_time: KIMI_RESET_5H },
        limit_7d: { used_ratio: '0.255', reset_time: '2026-09-17T00:00:00.123456789Z' },
      },
    })
    assert.deepEqual(usage.limits, [
      { id: 'rolling', status: 'rate-limited', percent: 100, resetsAt: KIMI_RESET_5H },
      { id: 'weekly', status: 'ok', percent: 25.5, resetsAt: '2026-09-17T00:00:00.123456789Z' },
    ])
  })

  it('keeps only the windows Kimi reports without fabricating missing ones', () => {
    const onlyRolling = parseModelUsage('kimi-code', {
      usages: { limit_5h: { used_ratio: 0.1, reset_time: KIMI_RESET_5H } },
    })
    assert.deepEqual(onlyRolling.limits, [
      { id: 'rolling', status: 'ok', percent: 10, resetsAt: KIMI_RESET_5H },
    ])
    const rollingAndMonth = parseModelUsage('kimi-code', {
      usages: {
        limit_5h: { used_ratio: 0.1, reset_time: KIMI_RESET_5H },
        limit_7d: null,
        limit_month_total: { used_ratio: 0.5, reset_time: KIMI_RESET_MONTH },
      },
    })
    assert.deepEqual(rollingAndMonth.limits.map((limit) => limit.id), ['rolling', 'monthly'])
  })

  it('keeps Kimi windows without reset_time instead of rejecting or inventing a reset', () => {
    const usage = parseModelUsage('kimi-code', {
      usages: {
        limit_5h: { used_ratio: 0.3 },
        limit_7d: { used_ratio: 0.2, reset_time: null },
      },
    })
    assert.deepEqual(usage.limits, [
      { id: 'rolling', status: 'ok', percent: 30 },
      { id: 'weekly', status: 'ok', percent: 20 },
    ])
    assert.equal('resetsAt' in usage.limits[0], false)
    assert.equal('resetsAt' in usage.limits[1], false)
  })

  it('accepts empty or partial Kimi usages without inventing windows', () => {
    assert.deepEqual(parseModelUsage('kimi-code', { usages: {} }), { limits: [] })
    assert.deepEqual(parseModelUsage('kimi-code', {
      usages: { limit_5h: null, limit_7d: null, limit_month_total: null },
    }), { limits: [] })
    assert.deepEqual(parseModelUsage('kimi-code', {
      usages: { limit_7d: { used_ratio: 0.2, reset_time: KIMI_RESET_7D } },
    }).limits, [
      { id: 'weekly', status: 'ok', percent: 20, resetsAt: KIMI_RESET_7D },
    ])
    assert.deepEqual(parseModelUsage('kimi-code', {
      usages: { limit_month_total: { used_ratio: 0.5, reset_time: KIMI_RESET_MONTH } },
    }).limits, [
      { id: 'monthly', status: 'ok', percent: 50, resetsAt: KIMI_RESET_MONTH },
    ])
  })

  it('rejects missing, non-finite, out-of-range and malformed Kimi entries', () => {
    const valid = { used_ratio: 0.2, reset_time: KIMI_RESET_5H }
    const invalidEntries: Array<[string, unknown]> = [
      ['missing used_ratio', { reset_time: KIMI_RESET_5H }],
      ['NaN used_ratio', { used_ratio: Number.NaN, reset_time: KIMI_RESET_5H }],
      ['infinite used_ratio', { used_ratio: Number.POSITIVE_INFINITY, reset_time: KIMI_RESET_5H }],
      ['negative used_ratio', { used_ratio: -0.01, reset_time: KIMI_RESET_5H }],
      ['used_ratio above 1', { used_ratio: 1.01, reset_time: KIMI_RESET_5H }],
      ['empty string used_ratio', { used_ratio: '', reset_time: KIMI_RESET_5H }],
      ['non-numeric string used_ratio', { used_ratio: 'half', reset_time: KIMI_RESET_5H }],
      ['non-string reset_time', { used_ratio: 0.2, reset_time: 42 }],
      ['empty string reset_time', { used_ratio: 0.2, reset_time: '' }],
      ['invalid reset_time', { used_ratio: 0.2, reset_time: 'not-a-date' }],
      ['reset_time without timezone', { used_ratio: 0.2, reset_time: '2026-09-11T18:00:00' }],
      ['malformed limit_5h', 'half'],
    ]
    for (const [name, entry] of invalidEntries) {
      assert.throws(
        () => parseModelUsage('kimi-code', { usages: { limit_5h: entry } }),
        /invalid usage limits/,
        name,
      )
    }
    assert.throws(() => parseModelUsage('kimi-code', null), /invalid usage limits/)
    assert.throws(() => parseModelUsage('kimi-code', {}), /invalid usage limits/)
    assert.throws(() => parseModelUsage('kimi-code', { usages: null }), /invalid usage limits/)
    assert.throws(() => parseModelUsage('kimi-code', {
      usages: { limit_5h: valid, limit_7d: { used_ratio: 1.5, reset_time: KIMI_RESET_7D } },
    }), /invalid usage limits/)
    assert.throws(() => parseModelUsage('kimi-code', {
      usages: { limit_5h: valid, limit_month_total: { used_ratio: 0.5, reset_time: 'bad' } },
    }), /invalid usage limits/)
    assert.throws(() => parseModelUsage('kimi-code', {
      usages: { limit_5h: valid, limit_7d: { used_ratio: 0.2, reset_time: 42 } },
    }), /invalid usage limits/)
  })

  it('rejects providers without a usage parser', () => {
    assert.throws(() => parseModelUsage('deepseek', {}), /does not report usage limits/)
  })

  it('keeps OpenCode on fetch and refuses direct fetch for Kimi without the native bridge', async () => {
    await assert.rejects(fetchModelUsage('opencode-go', ''), /Add an API key/)
    await assert.rejects(fetchModelUsage('kimi-code', 'kimi-key'), /native Settings bridge/)
  })
})
