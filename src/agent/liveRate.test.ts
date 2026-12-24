import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { OutputRateAccumulator } from '../shared/outputRate.ts'
import type { TokenUsage } from '../shared/types.ts'
import { RoundLiveRate } from './liveRate.ts'
import type { LiveRateClock } from './liveRate.ts'
import type { TurnAccounting } from './runtimeTypes.ts'

class FakeClock implements LiveRateClock {
  nowMs = 0
  private nextId = 0
  private readonly timers = new Map<number, () => void>()
  readonly delays: number[] = []

  now(): number {
    return this.nowMs
  }

  setInterval(callback: () => void, ms: number): unknown {
    const id = ++this.nextId
    this.timers.set(id, callback)
    this.delays.push(ms)
    return id
  }

  clearInterval(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  get activeTimers(): number {
    return this.timers.size
  }

  callbacks(): (() => void)[] {
    return [...this.timers.values()]
  }

  advance(ms: number): void {
    this.nowMs += ms
  }

  tick(ms = 1000): void {
    this.nowMs += ms
    for (const callback of this.callbacks()) callback()
  }
}

const makeTurn = (): TurnAccounting => ({
  usage: { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 },
  outputRate: new OutputRateAccumulator(),
})

describe('round live rate reporting', () => {
  it('recomputes and publishes on two silent 1s ticks as generation time grows', () => {
    const clock = new FakeClock()
    const turn = makeTurn()
    const published: TokenUsage[] = []
    const live = new RoundLiveRate(turn, (usage) => published.push(usage), clock)

    live.add(40)
    assert.equal(clock.activeTimers, 1)
    assert.deepEqual(clock.delays, [1000])
    assert.equal(published.length, 0, 'no estimate before the minimum sampling window')

    clock.tick(1000)
    assert.equal(published.length, 1)
    assert.equal(published[0].liveOutputRate, 40)
    assert.equal(clock.activeTimers, 1)
    assert.deepEqual(clock.delays, [1000, 1000], 'restarted tick still runs once per second')
    assert.equal('liveOutputRate' in turn.usage, false, 'estimates never pollute real turn usage')

    clock.tick(1000)
    assert.equal(published.length, 2)
    assert.equal(published[1].liveOutputRate, 20, 'no new chunks lower the rate as time passes')
    assert.equal(clock.activeTimers, 1)
    assert.equal('liveOutputRate' in turn.usage, false)
  })

  it('end clears the timer, ignores late chunks/ticks, and keeps real usage unchanged', () => {
    const clock = new FakeClock()
    const turn = makeTurn()
    const published: TokenUsage[] = []
    const live = new RoundLiveRate(turn, (usage) => published.push(usage), clock)

    live.add(40)
    const staleTick = clock.callbacks()[0]
    clock.tick(1000)
    assert.equal(published.length, 1)
    assert.equal(clock.activeTimers, 1)

    live.end()
    assert.equal(clock.activeTimers, 0)
    staleTick()
    live.add(50)
    assert.equal(clock.activeTimers, 0, 'late chunks cannot restart a finished round timer')
    assert.equal(published.length, 1)
    assert.equal(turn.outputRate.liveView(clock.nowMs).estimated, false)
    assert.equal(turn.outputRate.liveView(clock.nowMs).rate, undefined)

    // Real provider usage still calibrates the task exactly as before.
    assert.equal(turn.outputRate.add(100, 2000), 50)
    assert.deepEqual(turn.outputRate.liveView(clock.nowMs), { rate: 50, estimated: false })
  })

  it('retry reset discards the old timer/estimate and starts a clean single timer', () => {
    const clock = new FakeClock()
    const turn = makeTurn()
    const published: TokenUsage[] = []
    const live = new RoundLiveRate(turn, (usage) => published.push(usage), clock)

    live.add(40)
    clock.tick(1000)
    assert.equal(published.length, 1)
    assert.equal(published[0].liveOutputRate, 40)
    const preResetTick = clock.callbacks()[0]

    live.reset()
    assert.equal(clock.activeTimers, 0, 'reset stops the previous attempt timer')
    assert.equal(turn.outputRate.liveView(clock.nowMs).estimated, false)
    preResetTick()
    assert.equal(published.length, 1, 'a stale tick after reset cannot publish')

    // The retry's first chunks start a fresh elapsed window with no double counting.
    live.add(15)
    assert.equal(clock.activeTimers, 1)
    preResetTick()
    assert.equal(published.length, 1, 'old timer token stays inert while the new timer runs')
    clock.tick(1000)
    assert.equal(published.length, 2)
    assert.equal(published[1].liveOutputRate, 15)
    assert.equal(clock.activeTimers, 1)
    assert.ok(clock.delays.every((delay) => delay === 1000))
    live.end()
    assert.equal(clock.activeTimers, 0)
  })
})
