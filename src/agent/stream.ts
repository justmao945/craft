import { z } from 'zod'
import { estimateOutputTokens } from '../shared/outputRate.ts'
import type { AssistantMessage } from './context.ts'

/** The provider's usage block; DeepSeek reports cached prompt tokens in its own field, OpenAI-style
 *  gateways under prompt_tokens_details. */
const UsageSchema = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number().optional(),
  total_tokens: z.number().optional(),
  prompt_cache_hit_tokens: z.number().optional(),
  prompt_cache_miss_tokens: z.number().optional(),
  prompt_tokens_details: z.object({ cached_tokens: z.number().optional() }).nullish(),
})

export type StreamUsage = z.infer<typeof UsageSchema>

/** One SSE chunk of a streaming completion: text deltas and tool-call fragments by index.
 *  OpenCode Go sends explicit nulls on continuation fragments (`id: null`, `function.name: null`),
 *  so nullable tool-call fields are accepted rather than treated as malformed chunks. */
export const StreamChunkSchema = z.object({
  choices: z.array(z.object({
    delta: z.object({
      content: z.string().nullish(),
      reasoning_content: z.string().nullish(),
      tool_calls: z.array(z.object({
        index: z.number(),
        id: z.string().nullish(),
        function: z.object({
          name: z.string().nullish(),
          arguments: z.string().nullish(),
        }).nullish(),
      })).nullish(),
    }).nullish(),
    finish_reason: z.string().nullish(),
  })).nullish(),
  // Null on every chunk but the last one when stream_options.include_usage is set.
  usage: UsageSchema.nullish(),
  // A generation failure ends the stream with this field and empty choices, without [DONE].
  error: z.object({ message: z.string() }).nullish(),
})

export interface CompletionStreamHandlers {
  /** The accumulated content so far, or the accumulated reasoning so far. */
  onContent?(text: string): void
  onReasoning?(text: string): void
  onUsage?(usage: StreamUsage): void
  /** First actual output fragment of this attempt; role-only metadata does not fire it. */
  onFirstOutput?(): void
  /** Estimated tokens contributed by one output fragment, for live rate display only. */
  onOutput?(estimatedTokens: number): void
}

interface StreamCall {
  id: string
  name: string
  arguments: string
}

/** Accumulates one Chat Completions SSE stream into the assistant message it describes. */
export class CompletionStream {
  finishReason: string | undefined
  private content = ''
  private reasoning = ''
  private readonly calls = new Map<number, StreamCall>()
  private readonly handlers: CompletionStreamHandlers
  private readonly now: () => number
  private firstOutputAt: number | undefined
  private lastOutputAt: number | undefined
  private completed = false

  constructor(handlers: CompletionStreamHandlers = {}, now: () => number = () => performance.now()) {
    this.handlers = handlers
    this.now = now
  }

  /** Parses and applies one `data:` JSON payload; malformed chunks and provider errors throw. */
  push(payload: string): void {
    const chunk = StreamChunkSchema.parse(JSON.parse(payload))
    if (chunk.error) throw new Error(chunk.error.message)
    if (chunk.usage) this.handlers.onUsage?.(chunk.usage)
    for (const choice of chunk.choices ?? []) {
      if (choice.finish_reason) this.finishReason = choice.finish_reason
      const delta = choice.delta
      if (!delta) continue
      if (delta.content) {
        this.markOutput()
        this.content += delta.content
        this.handlers.onContent?.(this.content)
        this.emitOutput(delta.content)
      }
      if (delta.reasoning_content) {
        this.markOutput()
        this.reasoning += delta.reasoning_content
        this.handlers.onReasoning?.(this.reasoning)
        this.emitOutput(delta.reasoning_content)
      }
      for (const fragment of delta.tool_calls ?? []) {
        if (fragment.id || fragment.function?.name || fragment.function?.arguments) this.markOutput()
        let call = this.calls.get(fragment.index)
        if (!call) {
          call = { id: '', name: '', arguments: '' }
          this.calls.set(fragment.index, call)
        }
        let output = ''
        if (fragment.id) {
          if (!call.id) output += fragment.id
          call.id = fragment.id
        }
        if (fragment.function?.name) {
          call.name += fragment.function.name
          output += fragment.function.name
        }
        if (fragment.function?.arguments) {
          call.arguments += fragment.function.arguments
          output += fragment.function.arguments
        }
        if (output) this.emitOutput(output)
      }
    }
  }

  /** Marks the round's stream as fully ended; timing only covers actual output (first through last
   *  content/reasoning/tool-call fragment), so prefill and post-generation trailer/EOF waits are
   *  excluded. */
  complete(): void {
    this.completed = true
  }

  /** Milliseconds from the first to the last content/reasoning/tool-call fragment; undefined until
   *  the stream completes successfully or when no positive generation interval exists. */
  get generationMs(): number | undefined {
    if (!this.completed || this.firstOutputAt === undefined || this.lastOutputAt === undefined) return undefined
    const duration = this.lastOutputAt - this.firstOutputAt
    return Number.isFinite(duration) && duration > 0 ? duration : undefined
  }

  private markOutput(): void {
    const at = this.now()
    if (this.firstOutputAt === undefined) {
      this.firstOutputAt = at
      this.handlers.onFirstOutput?.()
    }
    this.lastOutputAt = at
  }

  private emitOutput(text: string): void {
    if (!this.handlers.onOutput) return
    const tokens = estimateOutputTokens(text)
    if (tokens > 0) this.handlers.onOutput(tokens)
  }

  /** The completed assistant turn, including any replayed reasoning and assembled tool calls. */
  assistant(): AssistantMessage {
    const assistant: AssistantMessage = { role: 'assistant', content: this.content || null }
    // DeepSeek V4 requires reasoning_content replayed on assistant turns once thinking was used.
    if (this.reasoning) assistant.reasoning_content = this.reasoning
    if (this.calls.size) {
      assistant.tool_calls = [...this.calls.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, call]) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }))
    }
    return assistant
  }
}
