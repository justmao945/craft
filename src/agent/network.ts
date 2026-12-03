/**
 * Transport-level resilience for the agent's HTTP. A phone's network drops or is suspended for
 * seconds at a time — weak signal, the system blocking or freezing a background app — and a frozen
 * process learns of it only once it thaws, with the request that was in flight already dead. The
 * provider answering with an error is not a network failure and is never retried here.
 */

/** The request never completed: no route, a dropped connection or a stalled stream. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

/** The waits before the second, third… attempt; the last failure surfaces once these are used up. */
export const NETWORK_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 40_000]

/** The provider streams reasoning and text as they are produced, so this long without a single
 *  byte means the connection is dead, not that the model is thinking. */
export const STREAM_STALL_MS = 120_000
/** Search and fetch answer within seconds; this long without a response is a dead request. */
export const TOOL_READ_TIMEOUT_MS = 120_000
/** Bound on establishing a connection, which a silent network would otherwise never report. */
export const CONNECT_TIMEOUT_MS = 30_000

export interface NetworkRetryHooks {
  /** The run's stop: a retry that is waiting when the user stops ends right there. */
  signal?: AbortSignal
  /** Before each wait, with the attempt number and the attempts allowed. */
  onRetry?(attempt: number, total: number): void
  /** Once the retried call got through, or was given up, so that a step's status can return. */
  onRetryEnd?(): void
}

/** Runs `run`; a `NetworkError` is retried after a growing delay, at most `NETWORK_RETRY_DELAYS_MS` times. */
export async function withNetworkRetry<T>(run: () => Promise<T>, hooks: NetworkRetryHooks = {}): Promise<T> {
  const total = NETWORK_RETRY_DELAYS_MS.length
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await run()
      if (attempt > 0) hooks.onRetryEnd?.()
      return result
    } catch (error) {
      const delay: number | undefined = NETWORK_RETRY_DELAYS_MS[attempt]
      if (!(error instanceof NetworkError) || delay === undefined) {
        if (attempt > 0) hooks.onRetryEnd?.()
        throw error
      }
      hooks.onRetry?.(attempt + 1, total)
      await waitForRetry(delay, hooks.signal)
    }
  }
}

async function waitForRetry(delay: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted) throw signal.reason
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onStop); resolve() }, delay)
  const onStop = () => { clearTimeout(timer); reject(signal?.reason) }
  signal?.addEventListener('abort', onStop, { once: true })
  return promise
}
