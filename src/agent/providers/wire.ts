import type { AgentConfig } from '../../shared/types.ts'
import type { ModelMessage } from '../context.ts'
import { stripMessageMetadata } from '../context.ts'
import { wireMessagesWithPlan, wireSystemContent } from '../contextBreakdown.ts'
import type { ChatCompat } from './compat.ts'
import type { ToolList } from './types'

export interface ChatBodyOptions {
  compat: ChatCompat
  config: AgentConfig
  messages: ModelMessage[]
  activeTools: ToolList
  plan?: string
}

function toWireMessage(message: ModelMessage, compat: ChatCompat): ModelMessage {
  const wire = stripMessageMetadata(message)
  if (wire.role === 'assistant') {
    const toolCalls = wire.tool_calls?.map((call) => ({ ...call, type: call.type ?? 'function' }))
    // DeepSeek V4 requires reasoning_content on every assistant turn once thinking was used, and
    // non-empty content on tool-call turns. omp sends "." there because some endpoints reject "".
    const content = wire.content && wire.content.length > 0
      ? wire.content
      : toolCalls?.length ? compat.emptyToolCallContent : (wire.content ?? null)
    const assistant: Record<string, unknown> = {
      role: 'assistant',
      content,
      ...(compat.reasoningReplay ? { reasoning_content: wire.reasoning_content ?? '' } : {}),
      ...(toolCalls?.length ? { tool_calls: toolCalls } : {}),
    }
    return assistant as unknown as ModelMessage
  }
  if (wire.role === 'user' && Array.isArray(wire.content) && compat.convertPart) {
    return { ...wire, content: wire.content.map(compat.convertPart) }
  }
  return wire
}

/** Normalizes the saved context into the provider's message list, applying the metadata marker
 *  policy and any provider-specific content-part conversion. */
export function wireMessages(messages: ModelMessage[], compat: ChatCompat): ModelMessage[] {
  const out: ModelMessage[] = []
  let pendingReminder: string | undefined
  for (const message of messages) {
    if (message.role === 'latest_reminder') {
      if (compat.latestReminder === 'role') {
        out.push(toWireMessage(message, compat))
      } else {
        pendingReminder = message.content
      }
      continue
    }
    if (pendingReminder !== undefined) {
      if (message.role === 'user') {
        const content = typeof message.content === 'string'
          ? `${pendingReminder}\n\n${message.content}`
          : [{ type: 'text' as const, text: pendingReminder }, ...message.content]
        out.push(toWireMessage({ ...message, content }, compat))
      } else {
        out.push({ role: 'user', content: pendingReminder })
        out.push(toWireMessage(message, compat))
      }
      pendingReminder = undefined
      continue
    }
    out.push(toWireMessage(message, compat))
  }
  if (pendingReminder !== undefined) out.push({ role: 'user', content: pendingReminder })
  return out
}

/** Builds the OpenAI-compatible Chat Completions body shared by both providers. */
export function buildChatBody(options: ChatBodyOptions): Record<string, unknown> {
  const wire = wireMessages(options.messages, options.compat)
  const system = wire[0]
  if (system?.role === 'system' && typeof system.content === 'string') {
    wire[0] = { ...system, content: wireSystemContent(system.content, options.activeTools) }
  }
  const messages = wireMessagesWithPlan(wire, options.plan)
  return {
    model: options.compat.model,
    messages,
    reasoning_effort: options.config.reasoningEffort,
    stream: true,
    stream_options: { include_usage: true },
    ...(options.activeTools.length
      ? { tools: options.activeTools, ...(options.compat.supportsToolChoice ? { tool_choice: 'auto' } : {}) }
      : {}),
  }
}
