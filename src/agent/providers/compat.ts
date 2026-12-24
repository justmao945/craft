import type { ProviderId } from '../../shared/providers.ts'
import type { ContentPart } from '../context'

/** Where the provider `latest_reminder` metadata marker goes on the wire. DeepSeek accepts the
 *  role directly; OpenAI-compatible gateways may only know standard roles, so it is merged into
 *  the following user turn instead of being dropped. */
export type LatestReminderMode = 'role' | 'merge'

/** Per-provider Chat Completions compatibility switches, mirroring the parts of omp's provider
 *  compat rules the DeepSeek lanes differ on. The wire model itself comes from the resolved
 *  AgentConfig/model catalog, not from this table. */
export interface ChatCompat {
  latestReminder: LatestReminderMode
  /** Models whose gateway rejects `tool_choice` leave it out; `tools` alone defaults to auto. */
  supportsToolChoice: boolean
  /** DeepSeek V4 and Kimi thinking require reasoning_content on replayed assistant tool calls. */
  reasoningReplay: boolean
  /** Assistant content on tool-call turns when no text was produced. */
  emptyToolCallContent: string | null
  /** Provider-specific content-part conversion (for example file ids from another provider). */
  convertPart?: (part: ContentPart) => ContentPart
}

const OPENCODE_FILE_PLACEHOLDER = '[An image attached in an earlier turn used DeepSeek Files and is unavailable through OpenCode Go.]'
const KIMI_FILE_PLACEHOLDER = '[An image attached in an earlier turn used DeepSeek Files and is unavailable through Kimi Code.]'

function opencodePart(part: ContentPart): ContentPart {
  // DeepSeek Files ids only exist in DeepSeek's API; OpenCode Go accepts inline image URLs.
  return part.type === 'file' ? { type: 'text', text: OPENCODE_FILE_PLACEHOLDER } : part
}

function kimiPart(part: ContentPart): ContentPart {
  // Kimi Code accepts standard data-URL image parts, not DeepSeek Files ids.
  return part.type === 'file' ? { type: 'text', text: KIMI_FILE_PLACEHOLDER } : part
}

export const CHAT_COMPAT: Record<ProviderId, ChatCompat> = {
  deepseek: {
    latestReminder: 'role',
    supportsToolChoice: false,
    reasoningReplay: true,
    emptyToolCallContent: '.',
  },
  'opencode-go': {
    latestReminder: 'merge',
    supportsToolChoice: false,
    reasoningReplay: true,
    // Go forwards to the DeepSeek V4 family; keep the same non-empty tool-call content rule.
    emptyToolCallContent: '.',
    convertPart: opencodePart,
  },
  'kimi-code': {
    latestReminder: 'merge',
    // Kimi Code's Chat Completions API accepts standard tool_choice with tools.
    supportsToolChoice: true,
    reasoningReplay: true,
    // Replay the assistant message with null content and its reasoning_content, as Kimi returns it.
    emptyToolCallContent: null,
    convertPart: kimiPart,
  },
}
