/** Pure model-context helpers: JSONL codec, file edits and compaction cut points. No platform imports. */

import type { CostCurrency } from '../shared/providers'

/** Status emitted while a bounded text digest replaces earlier working-context messages. */
export const COMPACTION_STATUS = 'Compacting earlier context and building a text digest'

/** Marker text of the persisted chat divider shown when a compaction archived earlier messages;
 *  the archived count follows the colon. The role ('status'), not the text, drives rendering. */
export const COMPACTION_DIVIDER_TEXT = 'craft:context-compacted'

/** The user message that stands in for archived context: a note carrying the digest between tags. */
const COMPACTION_NOTE = '[Context compacted]'
const DIGEST_OPEN = '<context-digest>\n'
const DIGEST_CLOSE = '</context-digest>'

export interface ToolCall {
  id: string
  /** Provider call kind ('function'); absent only in contexts saved before it was echoed back. */
  type?: string
  function: { name: string; arguments: string }
}

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file_id: string }

/** Conservative vision token estimate per attached image for relative weights. */
export const IMAGE_TOKEN_WEIGHT = 1_000
/** Equivalent text chars per image for char-based recent-tail and compaction heuristics. */
const IMAGE_CONTEXT_CHARS = 4_000
const INLINE_IMAGE_PAYLOAD = /"url":"data:image\/[^"]*"/g

export interface TimestampedMessage {
  /** ISO-8601 time this message entered the context; persisted in JSONL and stripped on the wire. */
  at?: string
}

/** Provider usage for one assistant round, kept in context JSONL for cache/cost audits and stripped on the wire. */
export interface ContextUsage {
  input: number
  output: number
  cache: number
  /** Cached share of input prompt tokens, 0-100. */
  cacheRate: number
  /** Estimated cost of this round at the model's official list prices, in `currency`. */
  cost?: number
  /** Currency of `cost`; absent on older saved rounds, where it is CNY. */
  currency?: CostCurrency
  /** Some billed usage had no published price (e.g. an unpublished per-request fee). */
  costUnavailable?: boolean
}

export type AssistantMessage = TimestampedMessage & {
  role: 'assistant'
  content?: string | null
  reasoning_content?: string | null
  tool_calls?: ToolCall[]
  usage?: ContextUsage
}

export type ModelMessage =
  | TimestampedMessage & { role: 'system' | 'user'; content: string | ContentPart[] }
  | AssistantMessage
  | TimestampedMessage & { role: 'tool'; content: string; tool_call_id: string }
  /** DeepSeek user metadata marker; must sit directly before its user message. */
  | TimestampedMessage & { role: 'latest_reminder'; content: string }

/** Adds (or replaces) the JSONL timestamp in place. */
export function stampMessage<T extends ModelMessage>(message: T, at = new Date().toISOString()): T {
  message.at = at
  return message
}

/** Copy without JSONL-only metadata; the provider rejects unknown message fields. */
export function stripMessageMetadata<T extends ModelMessage>(message: T): T {
  const wire = { ...message }
  delete wire.at
  if (wire.role === 'assistant') delete wire.usage
  return wire
}

export function messageText(message: ModelMessage): string {
  if (message.role === 'assistant' || message.role === 'tool') return message.content ?? ''
  return typeof message.content === 'string'
    ? message.content
    : message.content.map((part) => part.type === 'text' ? part.text : '[image]').join('\n')
}

/** Only the user's words and the assistant's visible replies belong in durable recollection. */
export function dialogueBlocks(messages: ModelMessage[]): string[] {
  return messages.flatMap((message) => {
    if (message.role !== 'user' && message.role !== 'assistant') return []
    const text = messageText(message).trim()
    if (!text || text.startsWith(COMPACTION_NOTE) || text.startsWith('Latest real Kaiwu Craft preview screenshot')) return []
    return [`[${message.role}]\n${text}`]
  })
}

export function encodeContextJsonl(messages: ModelMessage[]): string {
  return messages.map((message) => JSON.stringify(message)).join('\n')
}

export function decodeContextJsonl(jsonl: string): ModelMessage[] {
  const messages = jsonl.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as ModelMessage)
  if (messages.length && messages[0].role !== 'system') throw new Error('Model context must start with a system message')
  return messages
}

/** 1-based inclusive line slice; offset past EOF yields empty content. */
export function sliceFileLines(content: string, offset = 1, limit?: number): { content: string; totalLines: number; offset: number } {
  const lines = content.split('\n')
  const start = Math.max(1, Math.floor(offset))
  const count = limit === undefined ? lines.length : Math.max(1, Math.floor(limit))
  return { content: lines.slice(start - 1, start - 1 + count).join('\n'), totalLines: lines.length, offset: start }
}

export function applyFileEdit(content: string, oldString: string, newString: string, replaceAll: boolean): { content: string; replacements: number } {
  if (!oldString) throw new Error('old_string must not be empty')
  const occurrences = content.split(oldString).length - 1
  if (!occurrences) throw new Error('old_string not found in file')
  if (occurrences > 1 && !replaceAll) {
    throw new Error(`old_string matches ${occurrences} locations; add surrounding context or set replace_all`)
  }
  return {
    content: replaceAll ? content.split(oldString).join(newString) : content.replace(oldString, newString),
    replacements: replaceAll ? occurrences : 1,
  }
}

/** Message JSON with inline base64 image payloads collapsed; base64 length is not prompt size. */
export function messageWeightJson(message: ModelMessage): string {
  return JSON.stringify(message).replace(INLINE_IMAGE_PAYLOAD, '"url":"data:image/[inline]"')
}

/** Number of non-text attachments in a user message. */
export function messageImageCount(message: ModelMessage): number {
  return message.role === 'user' && Array.isArray(message.content)
    ? message.content.filter((part) => part.type !== 'text').length
    : 0
}

function contextMessageChars(message: ModelMessage): number {
  return messageWeightJson(message).length + messageImageCount(message) * IMAGE_CONTEXT_CHARS
}

export function contextChars(messages: ModelMessage[]): number {
  return messages.reduce((total, message) => total + contextMessageChars(message), 0)
}

/** The digest of an earlier compaction: the inside of its note. */
function earlierDigest(message: ModelMessage): string[] {
  const text = messageText(message)
  if (message.role !== 'user' || !text.startsWith(COMPACTION_NOTE) || !text.endsWith(DIGEST_CLOSE)) return []
  const start = text.indexOf(DIGEST_OPEN)
  return start < 0 ? [] : [text.slice(start + DIGEST_OPEN.length, -DIGEST_CLOSE.length)]
}

/** The dialogue of `messages` within `maxChars`: earlier digests first, so a second compaction
 *  carries the first instead of dropping it with its note. What does not fit is elided in the middle. */
export function summarizeContext(messages: ModelMessage[], maxChars = 12_000): string {
  const digest = [...messages.flatMap(earlierDigest), ...dialogueBlocks(messages)].join('\n\n')
  if (digest.length <= maxChars) return digest
  const head = Math.floor(maxChars / 3)
  return `${digest.slice(0, head)}\n\n[… ${digest.length - maxChars} digest chars elided …]\n\n${digest.slice(-(maxChars - head))}`
}

/** The note the model reads in place of archived messages, with `digest` of the dialogue before it. */
export function compactionNote(digest: string, recall: string): string {
  return `${COMPACTION_NOTE} Earlier conversation is summarized below; only user and assistant dialogue is retained.${recall}\n\n${DIGEST_OPEN}${digest}${DIGEST_CLOSE}`
}

/**
 * Repairs what a compaction in an older build could save: a tool result whose request was
 * archived, or tool calls whose results were. The provider refuses both, which left the whole
 * conversation unable to continue. An orphan result is dropped; a call left unanswered gets an
 * error result, so the model repeats the tool instead of assuming it answered.
 */
export function repairModelContext(messages: ModelMessage[]): ModelMessage[] {
  const repaired: ModelMessage[] = []
  let open: ToolCall[] = []
  const closeCalls = () => {
    for (const call of open) {
      repaired.push(stampMessage({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: 'This tool result was lost when the context was compacted; call the tool again if needed.' }) }))
    }
    open = []
  }
  for (const message of messages) {
    if (message.role === 'assistant' && message.tool_calls?.length) {
      closeCalls()
      open = [...message.tool_calls]
      repaired.push(message)
      continue
    }
    if (message.role === 'tool') {
      const at = open.findIndex((call) => call.id === message.tool_call_id)
      if (at < 0) continue
      open.splice(at, 1)
      repaired.push(message)
      continue
    }
    closeCalls()
    repaired.push(message)
  }
  closeCalls()
  return repaired
}

/**
 * Cut index into messages: [1, cut) is archived, [cut, end) stays verbatim.
 * Hard rules (mirroring omp): never keep a leading tool result, never archive nothing,
 * always leave at least one non-system message verbatim.
 */
export function findCompactionCut(messages: ModelMessage[], recentCharLimit: number): number {
  let cut = messages.length - 1
  let kept = 0
  while (cut > 1 && kept < recentCharLimit) {
    kept += contextMessageChars(messages[cut])
    if (kept >= recentCharLimit) break
    cut -= 1
  }
  // A tool result never leads the kept part. A cut that lands inside a call batch moves back to
  // the assistant that issued it: the batch stays whole however large its results are, since the
  // provider refuses a result whose request was archived.
  while (cut > 1 && messages[cut].role === 'tool') cut -= 1
  return Math.max(cut, 1)
}
