/** Minimum interval between visible live-text renders. Re-parsing the whole streamed Markdown on
 *  every animation frame saturates a phone renderer on longer replies, so deltas coalesce to a
 *  readable cadence; the first update of a reply still goes out on the next frame. */
export const VISIBLE_STREAM_INTERVAL_MS = 80

export interface StreamScheduler {
  frame(callback: () => void): number
  cancel(id: number): void
  now(): number
}

const browserScheduler: StreamScheduler = {
  frame: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
}

/** Coalesces high-frequency stream updates into throttled animation-frame emits. The caller
 *  updates live state before requesting; the latest state is what the scheduled emit publishes. */
export class StreamPacer {
  private readonly emit: () => void
  private readonly interval: number
  private readonly scheduler: StreamScheduler
  private frameId: number | undefined
  private last = -Infinity

  constructor(emit: () => void, interval = VISIBLE_STREAM_INTERVAL_MS, scheduler = browserScheduler) {
    this.emit = emit
    this.interval = interval
    this.scheduler = scheduler
  }

  /** Schedules one publish if none is pending; a frame before the interval re-arms for the next one. */
  request(): void {
    if (this.frameId !== undefined) return
    const tick = () => {
      this.frameId = undefined
      const now = this.scheduler.now()
      if (now - this.last < this.interval) {
        this.frameId = this.scheduler.frame(tick)
        return
      }
      this.last = now
      this.emit()
    }
    this.frameId = this.scheduler.frame(tick)
  }

  /** Cancels a pending publish and makes the next request immediate again (new reply or round). */
  reset(): void {
    if (this.frameId !== undefined) this.scheduler.cancel(this.frameId)
    this.frameId = undefined
    this.last = -Infinity
  }
}
