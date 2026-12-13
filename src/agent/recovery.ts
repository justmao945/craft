import type { AgentConfig } from '../shared/types'
import { COMPACTION_STATUS, compactionNote, contextChars, findCompactionCut, summarizeContext } from './context'
import type { AssistantMessage, ModelMessage } from './context'
import { requestAssistant } from './modelClient'
import type { RequestControl, ToolList, UsageState } from './modelClient'
import { withNetworkRetry } from './network'
import type { NetworkRetryHooks } from './network'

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
  const request = () => withNetworkRetry(() => requestAssistant(config, messages, activeTools, usage, control, plan), retry)
  try {
    const assistant = await request()
    if (usage.finishReason !== 'length') return assistant
    if (await compactIfNeeded(messages, usage, triggerTokens, true, general, setStatus, onCompacted)) return await request()
    return assistant
  } catch (error) {
    if (!isContextOverflow(error)) throw error
    if (!(await compactIfNeeded(messages, usage, triggerTokens, true, general, setStatus, onCompacted))) throw error
    return await request()
  }
}

/** Shared assistant/App compaction; only the persistence and recall guarantees differ. */
export async function compactIfNeeded(messages: ModelMessage[], usage: UsageState, triggerTokens: number, force: boolean, general: boolean, setStatus: (text: string) => void, onCompacted?: (archivedMessages: number) => void): Promise<boolean> {
  if (!force && usage.promptTokens < triggerTokens) return false
  const cut = findCompactionCut(messages, RECENT_CHAR_LIMIT)
  const earlier = messages.slice(1, cut)
  if (!earlier.length) return false
  if (!force && contextChars(earlier) < MIN_COMPACTION_CHARS) return false
  usage.promptTokens = 0
  setStatus(COMPACTION_STATUS)
  const recall = general
    ? ' Earlier events remain in SQLite; use memory search/read to recall exact dialogue.'
    : ' Current sources and snapshots remain on disk.'
  messages.splice(1, cut - 1, { role: 'user', content: compactionNote(summarizeContext(earlier), recall) })
  onCompacted?.(earlier.length)
  return true
}
