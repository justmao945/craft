import { KAIWU_USER_AGENT, providerInfo } from '../../shared/providers.ts'
import type { AgentConfig } from '../../shared/types'
import type { ModelMessage } from '../context'
import { CHAT_COMPAT } from './compat.ts'
import { parseImageDataUrl } from './image.ts'
import { readPublicUrl, searchPublicWeb } from './publicWeb/index.ts'
import type { ProviderAdapter, ToolList } from './types.ts'
import { buildChatBody } from './wire.ts'

/** Kimi Code membership API over the domestic OpenAI-compatible Chat Completions endpoint. The
 *  catalog allowlists `k3.1-pro` and `k3.2-flash`; thinking is always on (low/high/max), images are
 *  inline data URLs and tools use standard function calling. It offers no client-facing search,
 *  speech, balance or usage API, so `web` uses the keyless public stack. */

const info = providerInfo('kimi-code')

export const kimiCodeProvider: ProviderAdapter = {
  info,
  web: {
    search: (_apiKey, query, count, needContent, retry) => searchPublicWeb(query, count, needContent, retry),
    read: (_apiKey, url, retry) => readPublicUrl(url, retry),
  },
  chatHeaders() {
    // Kimi Code requires clients to keep their real identity rather than impersonating first-party tools.
    return { 'User-Agent': KAIWU_USER_AGENT }
  },
  chatBody(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, plan?: string) {
    return buildChatBody({ compat: CHAT_COMPAT['kimi-code'], config, messages, activeTools, plan })
  },
  async uploadImage(_config, dataUrl) {
    parseImageDataUrl(dataUrl)
    return { type: 'image_url', image_url: { url: dataUrl } }
  },
}
