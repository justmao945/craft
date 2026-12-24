import { KAIWU_USER_AGENT, providerInfo } from '../../shared/providers.ts'
import type { AgentConfig } from '../../shared/types'
import type { ModelMessage } from '../context'
import { CHAT_COMPAT } from './compat.ts'
import { parseImageDataUrl } from './image.ts'
import { readKimiUrl, searchKimiWeb } from './kimiWeb.ts'
import type { ProviderAdapter, ToolList } from './types.ts'
import { buildChatBody } from './wire.ts'

/** Kimi Code membership API over the domestic OpenAI-compatible Chat Completions endpoint. The
 *  catalog allowlists `k3.1-pro` and `k3.2-flash`; thinking is always on (low/high/max), images are
 *  inline data URLs and tools use standard function calling. Kimi Code exposes its own web search
 *  and fetch services under the allowlisted `/coding/v1/search` and `/coding/v1/fetch` endpoints,
 *  authenticated with the saved Kimi Code API key; fetch falls back to the keyless local reader
 *  (which never receives the Kimi key), and no per-search price is published. It has no speech or
 *  balance service; plan usage quota is read through the native settings bridge. */

const info = providerInfo('kimi-code')

export const kimiCodeProvider: ProviderAdapter = {
  info,
  web: {
    search: (apiKey, query, count, needContent, retry) => searchKimiWeb(apiKey, query, count, needContent, retry),
    read: (apiKey, url, retry) => readKimiUrl(apiKey, url, retry),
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
