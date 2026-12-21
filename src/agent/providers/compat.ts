import { providerInfo } from '../../shared/providers.ts'
import type { ProviderId } from '../../shared/providers.ts'
import type { ContentPart } from '../context'

/** Where the DeepSeek `latest_reminder` metadata marker goes on the wire. DeepSeek accepts the
 *  role directly; OpenAI-compatible gateways may only know standard roles, so it is merged into
 *  the following user turn instead of being dropped. */
export type LatestReminderMode = 'role' | 'merge'

/** Per-provider Chat Completions compatibility switches, mirroring the parts of omp's provider
 *  compat rules that the two DeepSeek lanes differ on. */
export interface ChatCompat {
  /** Wire request model id. */
  model: string
  latestReminder: LatestReminderMode
  /** Models whose gateway rejects `tool_choice` leave it out; `tools` alone defaults to auto. */
  supportsToolChoice: boolean
  /** DeepSeek V4 requires reasoning_content on every assistant turn once thinking was used. */
  reasoningReplay: boolean
  /** Assistant content on tool-call turns when no text was produced (omp uses "." for DeepSeek). */
  emptyToolCallContent: string
  /** Provider-specific content-part conversion (for example file ids from another provider). */
  convertPart?: (part: ContentPart) => ContentPart
}

const OPENCODE_FILE_PLACEHOLDER = '[An image attached in an earlier turn used DeepSeek Files and is unavailable through OpenCode Go.]'

function opencodePart(part: ContentPart): ContentPart {
  // DeepSeek Files ids only exist in DeepSeek's API; OpenCode Go accepts inline image URLs.
  return part.type === 'file' ? { type: 'text', text: OPENCODE_FILE_PLACEHOLDER } : part
}

export const CHAT_COMPAT: Record<ProviderId, ChatCompat> = {
  deepseek: {
    model: providerInfo('deepseek').wireModel,
    latestReminder: 'role',
    supportsToolChoice: false,
    reasoningReplay: true,
    emptyToolCallContent: '.',
  },
  'opencode-go': {
    model: providerInfo('opencode-go').wireModel,
    latestReminder: 'merge',
    supportsToolChoice: false,
    reasoningReplay: true,
    // Go forwards to the DeepSeek V4 family; keep the same non-empty tool-call content rule.
    emptyToolCallContent: '.',
    convertPart: opencodePart,
  },
}
