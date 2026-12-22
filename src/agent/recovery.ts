import type { AgentConfig } from '../shared/types'
import { COMPACTION_STATUS, compactionNote, contextChars, findCompactionCut, stampMessage, summarizeContext } from './context'
import type { AssistantMessage, ModelMessage } from './context'
import { requestAssistant } from './modelClient'
import type { RequestControl, UsageState } from './modelClient'
import type { ToolList } from './providers/types'
import { withNetworkRetry } from './network'
import type { NetworkRetryHooks } from './network'
import { scaleUsageAfterShake, shakeLeavesHeadroom, shakeToolResults } from './shake'

const RECENT_CHAR_LIMIT = 20_000
/** Minimum compactable size; smaller threshold passes reclaim too little and would churn digests. */
const MIN_COMPACTION_CHARS = 20_000

/** Provider context-overflow signatures; matched like omp before forcing a compaction retry. */
function isContextOverflow(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /maximum context length|context[_ ]length|too many tokens|prompt is too long|input (is )?too long/i.test(message)
}

/**
 * omp-style recovery: on a provider context-overflow error, or a `length` finish reason
 * (output/context cap), compact locally (no model call involved) and retry once. Without
 * progress — nothing archivable — the original failure or truncated message stands.
 * A round is one request over unchanged messages, so a lost connection is simply sent again.
 * `general` is the assistant's conversation; an App work session is anything else.
 * `onCompacted` hears how many model messages a compaction archived.
 */
export async function requestWithRecovery(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, usage: UsageState, triggerTokens: number, control: RequestControl, retry: NetworkRetryHooks, general: boolean, setStatus: (text: string) => void, plan?: string, onCompacted?: (archivedMessages: number) => void): Promise<AssistantMessage> {
  const request = () => withNetworkRetry((connected) => requestAssistant(config, messages, activeTools, usage, control, plan, connected), retry)
  const recover = async (): Promise<AssistantMessage | undefined> => {
    // Overflow/length recovery is already paying a cold prefix rebuild; mechanical shake first
    // keeps the useful recent context and avoids a full digest when it restores headroom.
    if (localShake(messages, usage)) {
      try {
        const retried = await request()
        if (usage.finishReason !== 'length') return retried
      } catch (error) {
        if (!isContextOverflow(error)) throw error
      }
    }
    if (await compactIfNeeded(messages, usage, triggerTokens, true, general, setStatus, onCompacted)) return await request()
    return undefined
  }
  try {
    const assistant = await request()
    if (usage.finishReason !== 'length') return assistant
    return (await recover()) ?? assistant
  } catch (error) {
    if (!isContextOverflow(error)) throw error
    const recovered = await recover()
    if (recovered) return recovered
    throw error
  }
}

/** Local shake is deliberately gated by threshold/recovery callers so normal warm rounds keep
 *  the provider prefix cache intact. */
function localShake(messages: ModelMessage[], usage: UsageState): boolean {
  const shaken = shakeToolResults(messages)
  if (!shaken.changed) return false
  usage.promptTokens = scaleUsageAfterShake(usage.promptTokens, shaken.tokensBefore, shaken.tokensAfter)
  return true
}

/** Shared assistant/App compaction; only the persistence and recall guarantees differ. */
export async function compactIfNeeded(messages: ModelMessage[], usage: UsageState, triggerTokens: number, force: boolean, general: boolean, setStatus: (text: string) => void, onCompacted?: (archivedMessages: number) => void): Promise<boolean> {
  if (!force && usage.promptTokens < triggerTokens) return false
  if (!force && localShake(messages, usage) && shakeLeavesHeadroom(usage.promptTokens, triggerTokens)) {
    return true
  }
  const cut = findCompactionCut(messages, RECENT_CHAR_LIMIT)
  const earlier = messages.slice(1, cut)
  if (!earlier.length) return false
  if (!force && contextChars(earlier) < MIN_COMPACTION_CHARS) return false
  usage.promptTokens = 0
  setStatus(COMPACTION_STATUS)
  const recall = general
    ? ' Earlier events remain in SQLite; use memory search/read to recall exact dialogue.'
    : ' Current sources and snapshots remain on disk.'
  messages.splice(1, cut - 1, stampMessage({ role: 'user', content: compactionNote(summarizeContext(earlier), recall) }))
  onCompacted?.(earlier.length)
  return true
}
