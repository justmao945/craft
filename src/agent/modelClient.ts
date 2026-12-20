import { z } from 'zod'
import type { AgentConfig } from '../shared/types'
import { ModelErrorSchema } from '../shared/modelError'
import { ModelStreamError, openModelStream } from '../platform/modelStream'
import type { AssistantMessage, ModelMessage } from './context'
import { asStreamNetworkError, CONNECT_TIMEOUT_MS, NetworkError, STREAM_STALL_MS } from './network'

/** The DeepSeek Chat Completions client: one native streaming request per round. No agent or tool
 *  logic lives here; native delivery keeps the round alive when the chat document is hidden. */

export const STOP_MESSAGE = 'Kaiwu Craft was stopped by the user'

/** The provider's usage block; DeepSeek also reports the cached part of the prompt. */
const UsageSchema = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number().optional(),
  total_tokens: z.number().optional(),
  prompt_cache_hit_tokens: z.number().optional(),
  prompt_cache_miss_tokens: z.number().optional(),
})
/** One SSE chunk of a streaming completion: text deltas and tool-call fragments by index. */
const StreamChunkSchema = z.object({
  choices: z.array(z.object({
    delta: z.object({
      content: z.string().nullish(),
      reasoning_content: z.string().nullish(),
      tool_calls: z.array(z.object({
        index: z.number(),
        id: z.string().optional(),
        function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional(),
      })).optional(),
    }).nullish(),
    finish_reason: z.string().nullish(),
  })).optional(),
  // Null on every chunk but the last one when stream_options.include_usage is set.
  usage: UsageSchema.nullish(),
  // A generation failure ends the stream with this field and empty choices, without [DONE].
  error: z.object({ message: z.string() }).optional(),
})

/** Per-round provider telemetry: the live prompt usage drives the compaction trigger and the
 *  billed input/output/cache totals shown under the reply. */
export interface UsageState {
  promptTokens: number
  completionTokens: number
  cacheHitTokens: number
  /** True once the current request's response carried a usage block. */
  reported: boolean
  finishReason?: string
}

function resetUsage(usage: UsageState): void {
  usage.completionTokens = 0
  usage.cacheHitTokens = 0
  usage.reported = false
}

function recordUsage(usage: UsageState, reported: z.infer<typeof UsageSchema>): void {
  usage.promptTokens = reported.prompt_tokens
  usage.completionTokens = reported.completion_tokens ?? 0
  usage.cacheHitTokens = reported.prompt_cache_hit_tokens ?? 0
  usage.reported = true
}

/** The function tools a round offers, as sent to the provider. */
export type ToolList = readonly { type: string; function: { name: string; description: string; parameters: unknown } }[]

/** How the runtime controls one request: the run's stop signal and live text deltas for the chat. */
export interface RequestControl {
  /** The run's AbortSignal: stopping aborts the transport, or the wait before a retry, at once. */
  signal: AbortSignal
  aborted(): boolean
  onDelta?: (text: string) => void
  /** Reasoning text accumulated so far in this round; nothing arrives when the model sends none. */
  onReasoning?: (text: string) => void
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

/** Wire form of a context message; tool calls saved before their kind was kept gain it here. */
function toProviderMessage(message: ModelMessage): ModelMessage {
  if (message.role !== 'assistant' || !message.tool_calls) return message
  return { ...message, tool_calls: message.tool_calls.map((call) => ({ ...call, type: call.type ?? 'function' })) }
}

/** Adds a generated manifest to the wire system prompt so capability answers use this request's
 *  actual tools, never a stale hard-coded list or an assistant's earlier claim in the history. */
function messagesWithToolManifest(messages: ModelMessage[], activeTools: ToolList, plan?: string): ModelMessage[] {
  const wire = messages.map(toProviderMessage)
  const system = wire[0]
  if (system?.role !== 'system' || typeof system.content !== 'string') return wire
  const manifest = activeTools.map((tool) => `- ${tool.function.name}: ${tool.function.description}`).join('\n')
  wire[0] = {
    ...system,
    content: `${system.content}\n\n<available_tools>\nThis is the complete, current tool list, generated from the tools attached to this request. Total tools: ${activeTools.length}. When asked what tools or capabilities you have, answer from this list and use this total instead of recounting; ignore earlier claims about tool availability.\n${manifest}\n</available_tools>${plan ? `\n\n<todo>\nCurrent shared task plan. Keep it current with the todo tool after verified steps; never infer progress from old messages.\n${plan}\n</todo>` : ''}`,
  }
  return wire
}

function requestBody(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, plan?: string) {
  return {
    model: config.model, messages: messagesWithToolManifest(messages, activeTools, plan), reasoning_effort: config.reasoningEffort,
    stream: true, stream_options: { include_usage: true },
    ...(activeTools.length ? { tools: activeTools, tool_choice: 'auto' } : {}),
  }
}

function checkEndpoint(config: AgentConfig): void {
  if (!config.baseUrl.startsWith('https://')) throw new Error('Model endpoint must use HTTPS')
}

async function modelError(status: number, payload: unknown): Promise<Error> {
  const apiError = ModelErrorSchema.safeParse(payload)
  return new Error(apiError.success ? apiError.data.error.message : `Model request failed (${status})`)
}

/** Streams one completion over the native transport; stopping disconnects that request at once. */
export async function requestAssistant(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, usage: UsageState, control: RequestControl, plan?: string): Promise<AssistantMessage> {
  checkEndpoint(config)
  resetUsage(usage)
  if (control.aborted()) throw new Error(STOP_MESSAGE)
  let response
  try {
    response = await openModelStream({
      url: config.baseUrl,
      authorization: `Bearer ${config.apiKey}`,
      body: JSON.stringify(requestBody(config, messages, activeTools, plan)),
      signal: control.signal,
      connectTimeout: CONNECT_TIMEOUT_MS,
      readTimeout: STREAM_STALL_MS,
    })
  } catch (error) {
    if (control.aborted()) throw new Error(STOP_MESSAGE)
    throw new NetworkError(error instanceof Error ? error.message : String(error))
  }
  try {
    if (response.status < 200 || response.status >= 300) {
      throw await modelError(response.status, response.errorBody ? JSON.parse(response.errorBody) : undefined)
    }
    const reader = response.body.getReader()
    let buffer = ''
    let content = ''
    let reasoning = ''
    const calls: { id: string; name: string; arguments: string }[] = []
    let finishReason: string | undefined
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
        const chunk = StreamChunkSchema.parse(JSON.parse(payload))
        if (chunk.error) throw new Error(chunk.error.message)
        if (chunk.usage) recordUsage(usage, chunk.usage)
        for (const choice of chunk.choices ?? []) {
          if (choice.finish_reason) finishReason = choice.finish_reason
          const delta = choice.delta
          if (!delta) continue
          if (delta.content) {
            content += delta.content
            control.onDelta?.(content)
          }
          if (delta.reasoning_content) {
            reasoning += delta.reasoning_content
            control.onReasoning?.(reasoning)
          }
          for (const call of delta.tool_calls ?? []) {
            const target = (calls[call.index] ??= { id: '', name: '', arguments: '' })
            if (call.id) target.id = call.id
            if (call.function?.name) target.name += call.function.name
            if (call.function?.arguments) target.arguments += call.function.arguments
          }
        }
      }
      if (done) break
    }
    usage.finishReason = finishReason
    const assistant: AssistantMessage = { role: 'assistant', content: content || null }
    if (calls.length) {
      assistant.tool_calls = calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }))
    }
    return assistant
  } catch (error) {
    if (control.aborted()) throw new Error(STOP_MESSAGE)
    const networkError = asStreamNetworkError(error)
      ?? (error instanceof ModelStreamError ? new NetworkError(error.message) : undefined)
    if (networkError) throw networkError
    throw error
  }
}
