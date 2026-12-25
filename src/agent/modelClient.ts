import type { AgentConfig } from '../shared/types'
import { ModelErrorSchema } from '../shared/modelError'
import { ModelStreamError, openModelStream } from '../platform/modelStream'
import type { AssistantMessage, ModelMessage } from './context'
import { asStreamNetworkError, CONNECT_TIMEOUT_MS, NetworkError, STREAM_STALL_MS } from './network'
import { providerFor } from './providers'
import type { ToolList } from './providers/types'
import { CompletionStream } from './stream.ts'
import type { StreamUsage } from './stream.ts'

/** The Chat Completions client: one native streaming request per round through the configured
 *  provider adapter. No agent or tool logic lives here; native delivery keeps the round alive when
 *  the chat document is hidden. */

export const STOP_MESSAGE = 'Kaiwu Craft was stopped by the user'

/** Per-round provider telemetry: the live prompt usage drives the compaction trigger and the
 *  billed input/output/cache totals shown under the reply. */
export interface UsageState {
  promptTokens: number
  completionTokens: number
  cacheHitTokens: number
  /** True once the current request's response carried a usage block. */
  reported: boolean
  /** Milliseconds from this request's first output fragment to its last output fragment; stream
   *  trailer, usage, [DONE] and EOF wait are excluded. */
  generationMs?: number
  finishReason?: string
}

function resetUsage(usage: UsageState): void {
  usage.completionTokens = 0
  usage.cacheHitTokens = 0
  usage.reported = false
  usage.generationMs = undefined
}

function recordUsage(usage: UsageState, reported: StreamUsage): void {
  usage.promptTokens = reported.prompt_tokens
  usage.completionTokens = reported.completion_tokens ?? 0
  usage.cacheHitTokens = reported.prompt_cache_hit_tokens ?? reported.prompt_tokens_details?.cached_tokens ?? 0
  usage.reported = true
}

/** How the runtime controls one request: the run's stop signal and live text deltas for the chat. */
export interface RequestControl {
  /** The run's AbortSignal: stopping aborts the transport, or the wait before a retry, at once. */
  signal: AbortSignal
  aborted(): boolean
  onDelta?: (text: string) => void
  /** Reasoning text accumulated so far in this round; nothing arrives when the model sends none. */
  onReasoning?: (text: string) => void
  /** A new transport attempt starts (first try or retry); resets live estimation for this round. */
  onAttemptStart?: () => void
  /** First actual output fragment from the model stream; not fired for role-only metadata. */
  onFirstOutput?: () => void
  /** Estimated tokens from one streamed fragment, for live rate display only. */
  onOutput?: (estimatedTokens: number) => void
  /** Stable id of this conversation, sent to gateways that route or cache by session header. */
  sessionId?: string
}

/** DeepSeek user metadata marker (latest_reminder): date, weekday, platform and UI language.
 *  Location stays empty; one is pushed with each user message and replayed with the history. */
export function latestReminder(): string {
  const chinese = navigator.language.toLowerCase().startsWith('zh')
  const now = new Date()
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const weekday = now.toLocaleDateString(chinese ? 'zh-CN' : 'en-US', { weekday: 'long' })
  return `${date},${weekday},,App,${chinese ? '中文' : 'English'}`
}

function checkEndpoint(config: AgentConfig): void {
  if (!config.baseUrl.startsWith('https://')) throw new Error('Model endpoint must use HTTPS')
}

function modelError(status: number, payload: unknown): Error {
  const apiError = ModelErrorSchema.safeParse(payload)
  return new Error(apiError.success ? apiError.data.error.message : `Model request failed (${status})`)
}

/** Streams one completion over the native transport; stopping disconnects that request at once. */
export async function requestAssistant(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, usage: UsageState, control: RequestControl, plan?: string, connected?: () => void): Promise<AssistantMessage> {
  checkEndpoint(config)
  resetUsage(usage)
  if (control.aborted()) throw new Error(STOP_MESSAGE)
  control.onAttemptStart?.()
  const provider = providerFor(config)
  let response
  try {
    response = await openModelStream({
      url: config.baseUrl,
      authorization: `Bearer ${config.apiKey}`,
      headers: provider.chatHeaders(control.sessionId || crypto.randomUUID()),
      body: JSON.stringify(provider.chatBody(config, messages, activeTools, plan)),
      signal: control.signal,
      connectTimeout: CONNECT_TIMEOUT_MS,
      readTimeout: STREAM_STALL_MS,
    })
  } catch (error) {
    if (control.aborted()) throw new Error(STOP_MESSAGE)
    throw new NetworkError(error instanceof Error ? error.message : String(error))
  }
  try {
    // The transport is back once the HTTP response arrived, before the model has finished
    // streaming: a retry must stop reading as "network interrupted" from here on.
    connected?.()
    if (response.status < 200 || response.status >= 300) {
      let payload: unknown
      if (response.errorBody) {
        try {
          payload = JSON.parse(response.errorBody)
        } catch {
          payload = undefined
        }
      }
      throw modelError(response.status, payload)
    }
    const reader = response.body.getReader()
    let buffer = ''
    const stream = new CompletionStream({
      onContent: control.onDelta,
      onReasoning: control.onReasoning,
      onUsage: (reported) => recordUsage(usage, reported),
      onFirstOutput: control.onFirstOutput,
      onOutput: control.onOutput,
    })
    for (;;) {
      const { done, value } = await reader.read()
      buffer += value ?? ''
      const lines = buffer.split('\n')
      buffer = done ? '' : lines.pop() ?? ''
      for (const line of lines) {
        const data = line.trim()
        if (!data.startsWith('data:')) continue
        const payload = data.slice(5).trim()
        if (payload === '[DONE]') continue
        stream.push(payload)
      }
      if (done) break
    }
    stream.complete()
    usage.generationMs = stream.generationMs
    usage.finishReason = stream.finishReason
    return stream.assistant()
  } catch (error) {
    if (control.aborted()) throw new Error(STOP_MESSAGE)
    const networkError = asStreamNetworkError(error)
      ?? (error instanceof ModelStreamError ? new NetworkError(error.message) : undefined)
    if (networkError) throw networkError
    throw error
  }
}
