import type { ContextBreakdown, ContextCategory } from '../shared/types'
import { IMAGE_TOKEN_WEIGHT, messageImageCount, messageWeightJson } from './context.ts'
import type { ModelMessage } from './context.ts'

/** Mirrors COMPACTION_NOTE in context.ts; kept local so this module stays dependency-free for tests. */
const COMPACTION_PREFIX = '[Context compacted]'

/** Minimal wire tool shape used for prompt composition; matches modelClient's ToolList. */
export interface ContextTool {
  type: string
  function: { name: string; description: string; parameters: unknown }
}

/** The generated capability list appended to the system prompt on every request. */
export function availableToolsBlock(tools: readonly ContextTool[]): string {
  const manifest = tools.map((tool) => `- ${tool.function.name}: ${tool.function.description}`).join('\n')
  return `\n\n<available_tools>\nThis is the complete, current tool list, generated from the tools attached to this request. Total tools: ${tools.length}. When asked what tools or capabilities you have, answer from this list and use this total instead of recounting; ignore earlier claims about tool availability.\n${manifest}\n</available_tools>`
}

/** The shared task plan; appended to the tail of the request rather than the system prefix so
 * a plan update never invalidates the provider's cached conversation prefix. */
export function todoBlock(plan?: string): string {
  return plan ? `\n\n<todo>\nInternal context (not a new user request). Current shared task plan. Keep it current with the todo tool after verified steps; never infer progress from old messages.\n${plan}\n</todo>` : ''
}

/** Stable system content sent on the wire; only the tool manifest is included here. */
export function wireSystemContent(base: string, tools: readonly ContextTool[]): string {
  return `${base}${availableToolsBlock(tools)}`
}

/** Appends the live plan block at the very end of the wire request, leaving the cached prefix intact. */
export function wireMessagesWithPlan(messages: ModelMessage[], plan?: string): ModelMessage[] {
  const block = todoBlock(plan).trim()
  if (!block || !messages.length) return messages
  const last = messages[messages.length - 1]
  if (last.role === 'tool') {
    return [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${block}` }]
  }
  if (last.role === 'user') {
    if (typeof last.content === 'string') {
      return [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${block}` }]
    }
    return [...messages.slice(0, -1), { ...last, content: [...last.content, { type: 'text', text: block }] }]
  }
  return [...messages, { role: 'user', content: block }]
}

const CATEGORY_ORDER: ContextCategory[] = ['system', 'tools', 'plan', 'dialogue', 'calls', 'results', 'compaction', 'attachments', 'other']

/** Rough token weight per character: Latin text packs ~4 chars/token, CJK/dense scripts less. */
function tokenWeight(text: string): number {
  let ascii = 0
  let other = 0
  for (const character of text) {
    if ((character.codePointAt(0) ?? 0) < 128) ascii += 1
    else other += 1
  }
  return ascii / 4 + other * 0.65
}

function contentText(content: Extract<ModelMessage, { role: 'system' | 'user' }>['content']): string {
  return typeof content === 'string'
    ? content
    : content.map((part) => part.type === 'text' ? part.text : '').join('\n')
}

function classify(message: ModelMessage, weights: Record<ContextCategory, number>): void {
  if (message.role === 'system') {
    weights.system += tokenWeight(messageWeightJson(message))
    return
  }
  if (message.role === 'user') {
    if (typeof message.content === 'string') {
      const bucket = message.content.startsWith(COMPACTION_PREFIX) ? 'compaction' : 'dialogue'
      weights[bucket] += tokenWeight(messageWeightJson(message))
      return
    }
    const images = messageImageCount(message)
    weights[images > 0 ? 'attachments' : 'dialogue'] += tokenWeight(messageWeightJson(message)) + images * IMAGE_TOKEN_WEIGHT
    return
  }
  if (message.role === 'assistant') {
    const text = message.content ?? ''
    if (message.tool_calls?.length) {
      weights.calls += tokenWeight(JSON.stringify({ role: 'assistant', tool_calls: message.tool_calls }))
      if (text) weights.dialogue += tokenWeight(JSON.stringify({ role: 'assistant', content: text }))
      if (message.reasoning_content) weights.dialogue += tokenWeight(message.reasoning_content)
    } else {
      weights.dialogue += tokenWeight(JSON.stringify(message))
    }
    return
  }
  if (message.role === 'tool') {
    weights.results += tokenWeight(JSON.stringify(message))
    return
  }
  // latest_reminder and any unknown metadata ride with the dialogue they describe.
  weights.dialogue += tokenWeight(JSON.stringify(message))
}

/**
 * Splits the final prompt into its logical blocks and distributes the provider's exact
 * prompt_tokens across them by estimated content weight. Shares sum to totalTokens.
 */
export function buildContextBreakdown(messages: readonly ModelMessage[], tools: readonly ContextTool[], plan: string | undefined, totalTokens: number): ContextBreakdown | undefined {
  if (!Number.isFinite(totalTokens) || totalTokens <= 0) return undefined
  const weights: Record<ContextCategory, number> = {
    system: 0, tools: 0, plan: 0, dialogue: 0, calls: 0, results: 0, compaction: 0, attachments: 0, other: 0,
  }
  messages.forEach((message, index) => {
    if (index === 0 && message.role === 'system') {
      weights.system += tokenWeight(contentText(message.content))
      return
    }
    classify(message, weights)
  })
  weights.tools += tokenWeight(JSON.stringify(tools)) + tokenWeight(availableToolsBlock(tools))
  weights.plan += tokenWeight(todoBlock(plan))
  const totalWeight = CATEGORY_ORDER.reduce((sum, id) => sum + weights[id], 0)
  if (totalWeight <= 0) return undefined
  const pieces = CATEGORY_ORDER.filter((id) => weights[id] > 0).map((id, index) => {
    const exact = weights[id] / totalWeight * totalTokens
    const floor = Math.floor(exact)
    return { id, index, tokens: floor, remainder: exact - floor }
  })
  let leftover = totalTokens - pieces.reduce((sum, piece) => sum + piece.tokens, 0)
  for (const piece of [...pieces].sort((a, b) => b.remainder - a.remainder)) {
    if (leftover <= 0) break
    piece.tokens += 1
    leftover -= 1
  }
  return {
    total: totalTokens,
    parts: pieces
      .filter((piece) => piece.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens || a.index - b.index)
      .map(({ id, tokens }) => ({ id, tokens })),
  }
}
