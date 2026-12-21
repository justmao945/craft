import { registerPlugin } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'

interface ModelStreamEvent {
  id: string
  kind: 'open' | 'data' | 'done' | 'error'
  status?: number
  body?: string
  data?: string
  message?: string
}

interface CraftModelPlugin {
  start(options: {
    id: string
    url: string
    authorization: string
    body: string
    headers?: Record<string, string>
    connectTimeout: number
    readTimeout: number
  }): Promise<void>
  cancel(options: { id: string }): Promise<void>
  addListener(eventName: 'modelStream', listenerFunc: (event: ModelStreamEvent) => void): Promise<PluginListenerHandle>
}

const native = registerPlugin<CraftModelPlugin>('CraftModel')

/** A transport failure, distinct from provider errors and malformed model payloads. */
export class ModelStreamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelStreamError'
  }
}

export interface ModelStreamResponse {
  status: number
  /** Non-2xx responses carry their complete body here; successful responses stream instead. */
  errorBody: string
  body: ReadableStream<string>
}

/** Opens one native SSE request. Native events keep arriving when Android hides or freezes the
 *  chat document; aborting disconnects the actual request rather than only detaching its promise. */
export async function openModelStream(options: {
  url: string
  authorization: string
  body: string
  headers?: Record<string, string>
  signal: AbortSignal
  connectTimeout: number
  readTimeout: number
}): Promise<ModelStreamResponse> {
  const id = crypto.randomUUID()
  let controller!: ReadableStreamDefaultController<string>
  const body = new ReadableStream<string>({ start: (stream) => { controller = stream } })
  const { promise, resolve, reject } = Promise.withResolvers<ModelStreamResponse>()
  let listener: PluginListenerHandle | undefined
  let opened = false
  let finished = false

  const cleanup = () => {
    finished = true
    options.signal.removeEventListener('abort', onAbort)
    if (listener) void listener.remove()
  }
  const fail = (error: unknown) => {
    if (finished) return
    if (opened) controller.error(error)
    else reject(error)
    cleanup()
  }
  const onAbort = () => {
    void native.cancel({ id }).catch(() => {})
    fail(options.signal.reason)
  }
  try {
    listener = await native.addListener('modelStream', (event) => {
      if (event.id !== id || finished) return
      switch (event.kind) {
        case 'open': {
          opened = true
          const status = event.status ?? 0
          resolve({ status, errorBody: event.body ?? '', body })
          if (status < 200 || status >= 300) cleanup()
          break
        }
        case 'data':
          if (opened) controller.enqueue(event.data ?? '')
          break
        case 'done':
          if (opened) controller.close()
          else reject(new ModelStreamError('Model stream ended before its response arrived'))
          cleanup()
          break
        case 'error':
          fail(new ModelStreamError(event.message ?? 'Native model stream failed'))
          break
      }
    })
  } catch (error) {
    throw new ModelStreamError(error instanceof Error ? error.message : String(error))
  }

  options.signal.addEventListener('abort', onAbort, { once: true })
  if (options.signal.aborted) {
    onAbort()
    return promise
  }
  try {
    await native.start({
      id,
      url: options.url,
      authorization: options.authorization,
      body: options.body,
      headers: options.headers,
      connectTimeout: options.connectTimeout,
      readTimeout: options.readTimeout,
    })
  } catch (error) {
    fail(new ModelStreamError(error instanceof Error ? error.message : String(error)))
  }
  return promise
}
