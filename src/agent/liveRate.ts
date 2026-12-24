import { LIVE_RATE_EMIT_MS } from '../shared/outputRate.ts'
import type { TokenUsage } from '../shared/types.ts'
import type { TurnAccounting } from './runtimeTypes.ts'

export interface LiveRateClock {
  now(): number
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

const systemClock: LiveRateClock = {
  now: () => performance.now(),
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as number),
}

/** Connects one model round's streamed fragments to the shared turn accumulator. A retry resets
 *  this attempt's estimate; a controlled 1s tick recomputes the rate even when output goes silent,
 *  and notifications throttle to about one per second. */
export class RoundLiveRate {
  private readonly turn: TurnAccounting
  private readonly publish: (usage: TokenUsage) => void
  private readonly clock: LiveRateClock
  private readonly liveId: number
  private lastEmit = Number.NEGATIVE_INFINITY
  private timer: unknown
  private timerToken = 0
  private stopped = false

  constructor(turn: TurnAccounting, publish: (usage: TokenUsage) => void = () => {}, clock: LiveRateClock = systemClock) {
    this.turn = turn
    this.publish = publish
    this.clock = clock
    this.liveId = turn.outputRate.beginLive()
  }

  reset(): void {
    if (this.stopped) return
    this.stopTimer()
    this.turn.outputRate.resetLive(this.liveId)
    this.lastEmit = Number.NEGATIVE_INFINITY
  }

  /** Records an estimated fragment and publishes the throttled estimate when one is ready. */
  add(estimatedTokens: number, now = this.clock.now()): void {
    if (this.stopped) return
    this.turn.outputRate.addLive(this.liveId, estimatedTokens, now)
    if (this.publishIfReady(now)) this.restartTimer()
    else this.ensureTimer()
  }

  end(): void {
    this.stopped = true
    this.stopTimer()
    this.turn.outputRate.endLive(this.liveId)
  }

  private publishIfReady(now: number): boolean {
    const live = this.turn.outputRate.liveView(now)
    if (!live.estimated || live.rate === undefined || now - this.lastEmit < LIVE_RATE_EMIT_MS) return false
    this.lastEmit = now
    this.publish({ ...this.turn.usage, liveOutputRate: live.rate })
    return true
  }

  private ensureTimer(): void {
    if (this.timer !== undefined || this.stopped) return
    const token = ++this.timerToken
    this.timer = this.clock.setInterval(() => {
      if (this.stopped || token !== this.timerToken) return
      if (this.publishIfReady(this.clock.now())) this.restartTimer()
    }, LIVE_RATE_EMIT_MS)
  }

  private restartTimer(): void {
    this.stopTimer()
    this.ensureTimer()
  }

  private stopTimer(): void {
    this.timerToken += 1
    if (this.timer === undefined) return
    this.clock.clearInterval(this.timer)
    this.timer = undefined
  }
}
