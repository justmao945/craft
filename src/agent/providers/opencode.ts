import { KAIWU_USER_AGENT, providerInfo } from '../../shared/providers.ts'
import type { AgentConfig } from '../../shared/types'
import type { ModelMessage } from '../context'
import { CHAT_COMPAT } from './compat.ts'
import { parseImageDataUrl } from './image.ts'
import { readPublicUrl, searchPublicWeb } from './publicWeb/index.ts'
import type { ProviderAdapter, ToolList } from './types'
import { buildChatBody } from './wire.ts'

/** OpenCode Go serves the DeepSeek V4.1 Flash chat model over an OpenAI-compatible gateway. It has
 *  no search, fetch, speech or balance service; `web` uses the keyless public stack instead. */

const info = providerInfo('opencode-go')

export const opencodeGoProvider: ProviderAdapter = {
  info,
  web: {
    search: (_apiKey, query, count, needContent, retry) => searchPublicWeb(query, count, needContent, retry),
    read: (_apiKey, url, retry) => readPublicUrl(url, retry),
  },
  chatHeaders(sessionId) {
    // Go asks clients to identify themselves and route a conversation by its stable session header.
    return { 'User-Agent': KAIWU_USER_AGENT, 'x-opencode-session': sessionId }
  },
  chatBody(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, plan?: string) {
    return buildChatBody({ compat: CHAT_COMPAT['opencode-go'], config, messages, activeTools, plan })
  },
  async uploadImage(_config, dataUrl) {
    parseImageDataUrl(dataUrl)
    return { type: 'image_url', image_url: { url: dataUrl } }
  },
}
