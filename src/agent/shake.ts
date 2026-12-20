import type { ModelMessage } from './context'

/** Prefix of a tool result that local shake has already elided. */
export const SHAKEN_PREFIX = '[shaken ~'

const PREVIEW_SCREENSHOT_PREFIX = 'Latest real Kaiwu Craft preview screenshot'
const PREVIEW_ELIDED_TEXT = `${PREVIEW_SCREENSHOT_PREFIX}. [older preview screenshot elided to save context; take a new screenshot if needed]`
/** Conservative token weight per attached preview image for relative shake budgeting. */
const PREVIEW_IMAGE_TOKENS = 1_000

/** Auto-shake defaults, matching the shape of omp's mechanical shake: protect a recent tail
 * and only rewrite when the batch saves enough tokens to justify invalidating a warm prompt prefix. */
export const DEFAULT_SHAKE = {
  protectTokens: 16_000,
  minSavings: 4_000,
  minResultTokens: 80,
} as const

/** Shake rewrites an old prompt prefix, so only keep it instead of a digest compaction when it
 * leaves real headroom below the trigger; otherwise the next few tool rounds would shake again
 * and repeatedly invalidate the provider's prefix cache. */
export const SHAKE_HEADROOM = 0.8

/** Scale the previous provider prompt count by the estimated before/after shake ratio. */
export function scaleUsageAfterShake(promptTokens: number, tokensBefore: number, tokensAfter: number): number {
  if (!(promptTokens > 0) || !(tokensBefore > 0)) return Math.max(0, promptTokens)
  return Math.max(0, Math.round(promptTokens * tokensAfter / tokensBefore))
}

export function shakeLeavesHeadroom(promptTokens: number, triggerTokens: number): boolean {
  return promptTokens > 0 && triggerTokens > 0 && promptTokens <= Math.floor(triggerTokens * SHAKE_HEADROOM)
}

export interface ShakeOptions {
  /** Keep the newest estimated tokens of context intact. */
  protectTokens?: number
  /** Minimum total estimated savings required for a shake pass. */
  minSavings?: number
  /** Ignore small tool results whose placeholder would save too little. */
  minResultTokens?: number
}

export interface ShakeResult {
  changed: boolean
  /** Number of tool result messages replaced. */
  elided: number
  /** Number of old preview screenshot messages stripped of their image parts. */
  screenshotsElided: number
  /** Estimated tokens of the whole message array before/after. */
  tokensBefore: number
  tokensAfter: number
  /** Estimated tokens reclaimed from tool results and preview images. */
  tokensSaved: number
}

/** Cheap tokenizer-free estimate used only for relative shake budgets (ASCII ~4 chars/token,
 * CJK/non-ASCII ~1.5 chars/token). */
export function estimateTextTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) < 128) ascii += 1
    else other += 1
  }
  return ascii / 4 + other * 0.65
}

function messageTokens(message: ModelMessage): number {
  const images = message.role === 'user' && Array.isArray(message.content)
    ? message.content.filter((part) => part.type !== 'text').length
    : 0
  return estimateTextTokens(JSON.stringify(message)) + images * PREVIEW_IMAGE_TOKENS
}

function placeholder(toolName: string | undefined, tokens: number): string {
  return `${SHAKEN_PREFIX}${Math.max(1, Math.round(tokens))} tokens — ${toolName || 'tool'} output elided; re-run the tool if needed]`
}

/**
 * Local mechanical shake of old tool results. Mirrors omp's automatic shake intent without
 * extra model calls or artifact I/O: keep the newest `protectTokens` intact plus every result
 * of the in-flight tool batch, then replace older eligible tool outputs with a tiny marker.
 * Tool-call/result pairing and message order stay intact (providers reject orphaned calls), and
 * the newest user message / latest assistant reply are never touched.
 */
export function shakeToolResults(messages: ModelMessage[], options: ShakeOptions = {}): ShakeResult {
  const protectTokens = options.protectTokens ?? DEFAULT_SHAKE.protectTokens
  const minSavings = options.minSavings ?? DEFAULT_SHAKE.minSavings
  const minResultTokens = options.minResultTokens ?? DEFAULT_SHAKE.minResultTokens
  const tokensBefore = messages.reduce((sum, message) => sum + messageTokens(message), 0)
  const unchanged: ShakeResult = { changed: false, elided: 0, screenshotsElided: 0, tokensBefore, tokensAfter: tokensBefore, tokensSaved: 0 }
  if (messages.length === 0) return unchanged

  const toolNames = new Map<string, string>()
  let lastAssistantIndex = -1
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message.role !== 'assistant') continue
    lastAssistantIndex = index
    for (const call of message.tool_calls ?? []) toolNames.set(call.id, call.function.name)
  }

  // Messages inside the recent tail are protected; the tail includes the newest message itself.
  const protectedByTail = new Array<boolean>(messages.length).fill(false)
  let tailTokens = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    protectedByTail[index] = tailTokens < protectTokens
    tailTokens += messageTokens(messages[index])
  }

  const candidates: Array<{ index: number; kind: 'tool' | 'screenshot'; content: string; savings: number }> = []
  let totalSavings = 0
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (index > lastAssistantIndex) continue
    if (protectedByTail[index]) continue
    if (message.role === 'tool') {
      if (message.content.startsWith(SHAKEN_PREFIX)) continue
      const tokens = estimateTextTokens(message.content)
      if (tokens < minResultTokens) continue
      const marker = placeholder(toolNames.get(message.tool_call_id), tokens)
      const markerTokens = estimateTextTokens(marker)
      const savings = tokens - markerTokens
      if (savings <= 0) continue
      candidates.push({ index, kind: 'tool', content: marker, savings })
      totalSavings += savings
      continue
    }
    if (message.role === 'user' && Array.isArray(message.content)) {
      const isScreenshot = message.content.some((part) => part.type === 'text' && part.text.startsWith(PREVIEW_SCREENSHOT_PREFIX))
      const hasImage = message.content.some((part) => part.type !== 'text')
      if (!isScreenshot || !hasImage) continue
      const savings = messageTokens(message) - estimateTextTokens(PREVIEW_ELIDED_TEXT)
      if (savings <= 0) continue
      candidates.push({ index, kind: 'screenshot', content: PREVIEW_ELIDED_TEXT, savings })
      totalSavings += savings
    }
  }

  if (!candidates.length || totalSavings < minSavings) return unchanged

  for (const candidate of candidates) {
    const message = messages[candidate.index]
    if (candidate.kind === 'tool' && message.role === 'tool') message.content = candidate.content
    if (candidate.kind === 'screenshot' && message.role === 'user') message.content = candidate.content
  }
  return {
    changed: true,
    elided: candidates.filter((candidate) => candidate.kind === 'tool').length,
    screenshotsElided: candidates.filter((candidate) => candidate.kind === 'screenshot').length,
    tokensBefore,
    tokensAfter: Math.max(0, tokensBefore - totalSavings),
    tokensSaved: totalSavings,
  }
}
