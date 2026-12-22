/** Output speed in model tokens per second. Only a finite positive rate is meaningful; absent
 *  timing or output must stay absent rather than becoming a fabricated zero. */
export function sanitizeOutputRate(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Accumulates measured model generation across rounds of one task: provider completion tokens
 *  divided by the summed time from each round's first output fragment to its stream end. Rounds
 *  without both tokens and measurable generation time are ignored instead of lowering the rate. */
export class OutputRateAccumulator {
  private tokens = 0
  private durationMs = 0

  /** Adds one successful round and returns the task's cumulative rate, or the last valid one. */
  add(tokens: number, durationMs: number | undefined): number | undefined {
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return this.rate
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) return this.rate
    this.tokens += tokens
    this.durationMs += durationMs
    return this.rate
  }

  get rate(): number | undefined {
    if (!(this.durationMs > 0)) return undefined
    return sanitizeOutputRate(this.tokens / (this.durationMs / 1000))
  }
}
