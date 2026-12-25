/** Output speed in model tokens per second. Only a finite positive rate is meaningful; absent
 *  timing or output must stay absent rather than becoming a fabricated zero. */
export function sanitizeOutputRate(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Minimum elapsed generation time before a live stream shows an estimated rate. */
export const LIVE_RATE_MIN_MS = 250
/** Minimum interval between streamed live-rate usage notifications. */
export const LIVE_RATE_EMIT_MS = 1_000

/** Cheap, tokenizer-free output-token estimate for live feedback only. CJK characters are closer
 *  to one token each and ASCII closer to four characters per token; the result is never presented
 *  as a provider token count and is replaced by the real usage chunk when the stream finishes. */
export function estimateOutputTokens(text: string): number {
  if (!text) return 0
  let tokens = 0
  for (const char of text) {
    const code = char.codePointAt(0)!
    if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xfaff)) tokens += 0.65
    else if (code > 0x7f) tokens += 0.5
    else tokens += 0.25
  }
  return tokens
}

export interface LiveOutputRate {
  rate?: number
  /** True when the rate includes estimated tokens from streams that have not reported usage yet. */
  estimated: boolean
}

interface LiveStream {
  tokens: number
  startedAt?: number
}

/** Accumulates measured model generation across rounds of one task: provider completion tokens
 *  divided by the summed time from each round's first output fragment to its last output fragment
 *  (post-generation stream trailer/EOF waits excluded). Rounds without both tokens and measurable
 *  generation time are ignored instead of lowering the rate. Active streams contribute estimated
 *  tokens until their provider usage chunk calibrates them. */
export class OutputRateAccumulator {
  private tokens = 0
  private durationMs = 0
  private readonly streams = new Map<number, LiveStream>()
  private nextStreamId = 0

  /** Adds one successful round and returns the task's cumulative real rate, or the last valid one. */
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

  /** Registers one request attempt's stream; a retry resets the same handle's estimate. */
  beginLive(): number {
    const id = ++this.nextStreamId
    this.streams.set(id, { tokens: 0 })
    return id
  }

  resetLive(id: number): void {
    this.streams.set(id, { tokens: 0 })
  }

  /** Adds an incremental estimated token count; the clock starts at the first estimated output. */
  addLive(id: number, estimatedTokens: number, now: number): void {
    if (typeof estimatedTokens !== 'number' || !Number.isFinite(estimatedTokens) || estimatedTokens <= 0) return
    const stream = this.streams.get(id)
    if (!stream) return
    if (stream.startedAt === undefined) stream.startedAt = now
    stream.tokens += estimatedTokens
  }

  endLive(id: number): void {
    this.streams.delete(id)
  }

  /** Discards the live estimate and calibrates this round with real provider tokens and duration. */
  completeLive(id: number, tokens: number, durationMs: number | undefined): number | undefined {
    this.streams.delete(id)
    return this.add(tokens, durationMs)
  }

  /** Combined rate of calibrated rounds plus active estimates. Real-only data stays unmarked. */
  liveView(now: number): LiveOutputRate {
    const realRate = this.rate
    let estimatedTokens = 0
    let liveDurationMs = 0
    let hasEstimate = false
    for (const stream of this.streams.values()) {
      if (stream.startedAt === undefined || stream.tokens <= 0) continue
      hasEstimate = true
      estimatedTokens += stream.tokens
      liveDurationMs += Math.max(0, now - stream.startedAt)
    }
    if (!hasEstimate || liveDurationMs < LIVE_RATE_MIN_MS) {
      return realRate === undefined ? { estimated: false } : { rate: realRate, estimated: false }
    }
    const rate = sanitizeOutputRate((this.tokens + estimatedTokens) / ((this.durationMs + liveDurationMs) / 1000))
    return rate === undefined
      ? realRate === undefined ? { estimated: false } : { rate: realRate, estimated: false }
      : { rate, estimated: true }
  }
}
