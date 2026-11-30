import { CapacitorHttp } from '@capacitor/core'
import { z } from 'zod'
import type { AgentConfig } from '../types'
import type { AssistantMessage, ModelMessage } from './context'

/**
 * The DeepSeek Chat Completions client: one streaming request per round, with the native one-shot
 * request as the fallback. No agent or tool logic lives here.
 */

export const STOP_MESSAGE = 'Craft was stopped by the user'

const AssistantMessageSchema = z.object({
  role: z.literal('assistant'),
  content: z.string().nullish(),
  reasoning_content: z.string().nullish(),
  tool_calls: z.array(z.object({
    id: z.string(),
    // The provider requires the call kind back on every echoed message.
    type: z.string().default('function'),
    function: z.object({ name: z.string(), arguments: z.string() }),
  })).optional(),
})
const AssistantResponseSchema = z.object({
  choices: z.array(z.object({
    message: AssistantMessageSchema,
    finish_reason: z.string().optional(),
  })).min(1),
  usage: z.object({ prompt_tokens: z.number() }).optional(),
})
export const ModelErrorSchema = z.object({ error: z.object({ message: z.string() }) })

/** One SSE chunk of a streaming completion: text deltas and tool-call fragments by index. */
const StreamChunkSchema = z.object({
  choices: z.array(z.object({
    delta: z.object({
      content: z.string().nullish(),
      tool_calls: z.array(z.object({
        index: z.number(),
        id: z.string().optional(),
        function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional(),
      })).optional(),
    }).nullish(),
    finish_reason: z.string().nullish(),
  })).optional(),
  // Null on every chunk but the last one when stream_options.include_usage is set.
  usage: z.object({ prompt_tokens: z.number() }).nullish(),
  // A generation failure ends the stream with this field and empty choices, without [DONE].
  error: z.object({ message: z.string() }).optional(),
})

/** Per-round provider telemetry: the live prompt usage drives the compaction trigger. */
export interface UsageState {
  promptTokens: number
  finishReason?: string
}

/** The function tools a round offers, as sent to the provider. */
export type ToolList = readonly { type: string; function: { name: string; description: string; parameters: unknown } }[]

/** How the runtime controls one request: abort polling and live text deltas for the chat. */
export interface RequestControl {
  aborted(): boolean
  onDelta?: (text: string) => void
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

function requestBody(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, stream: boolean, plan?: string) {
  return {
    model: config.model, messages: messagesWithToolManifest(messages, activeTools, plan), reasoning_effort: config.reasoningEffort,
    ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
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

/**
 * Streams one completion over WebView fetch (the provider answers the CORS preflight), so the
 * chat shows the reply as it is written. When fetch cannot even start (CORS, no streaming stack)
 * the request never reached the provider and the native one-shot request answers instead.
 */
export async function requestAssistant(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, usage: UsageState, control: RequestControl, plan?: string): Promise<AssistantMessage> {
  checkEndpoint(config)
  if (control.aborted()) throw new Error(STOP_MESSAGE)
  // Unlike CapacitorHttp, fetch cancels for real: stop aborts the request itself.
  const controller = new AbortController()
  const timer = setInterval(() => { if (control.aborted()) controller.abort() }, 200)
  let response: Response
  try {
    response = await fetch(config.baseUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody(config, messages, activeTools, true, plan)),
      signal: controller.signal,
    })
  } catch {
    clearInterval(timer)
    if (control.aborted()) throw new Error(STOP_MESSAGE)
    return requestBuffered(config, messages, activeTools, usage, control, plan)
  }
  try {
    if (response.status < 200 || response.status >= 300) throw await modelError(response.status, await response.json())
    if (!response.body) throw new Error('Model response has no stream')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    let content = ''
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
        if (chunk.usage) usage.promptTokens = chunk.usage.prompt_tokens
        for (const choice of chunk.choices ?? []) {
          if (choice.finish_reason) finishReason = choice.finish_reason
          const delta = choice.delta
          if (!delta) continue
          if (delta.content) {
            content += delta.content
            control.onDelta?.(content)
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
    throw error
  } finally {
    clearInterval(timer)
  }
}

/** The native one-shot request, used when WebView fetch cannot start. */
async function requestBuffered(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, usage: UsageState, control: RequestControl, plan?: string): Promise<AssistantMessage> {
  checkEndpoint(config)
  if (control.aborted()) throw new Error(STOP_MESSAGE)
  // CapacitorHttp bypasses WebView CORS and keeps all traffic on the native stack.
  // It has no AbortSignal, so a stop detaches from the request instead of cancelling
  // the native call: the loop returns immediately, the stray response is discarded.
  const httpPromise = CapacitorHttp.post({
    url: config.baseUrl,
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    data: requestBody(config, messages, activeTools, false, plan),
  })
  const { promise: stopPromise, reject: rejectStop } = Promise.withResolvers<never>()
  const timer = setInterval(() => {
    if (control.aborted()) {
      clearInterval(timer)
      rejectStop(new Error(STOP_MESSAGE))
    }
  }, 200)
  httpPromise.then(() => clearInterval(timer), () => clearInterval(timer))
  const response = await Promise.race([httpPromise, stopPromise])
  const status = response.status
  const payload: unknown = response.data
  if (status < 200 || status >= 300) throw await modelError(status, payload)
  const parsed = AssistantResponseSchema.parse(payload)
  if (parsed.usage) usage.promptTokens = parsed.usage.prompt_tokens
  usage.finishReason = parsed.choices[0]?.finish_reason
  return parsed.choices[0].message
}
