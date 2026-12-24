import { z } from 'zod'
import { KAIWU_USER_AGENT } from '../../shared/providers.ts'
import { CONNECT_TIMEOUT_MS, TOOL_READ_TIMEOUT_MS, withNetworkRetry } from '../network.ts'
import type { NetworkRetryHooks } from '../network.ts'
import type { RawWebResult } from '../toolOutput.ts'
import { clampWebCount, shapeWebPage, shapeWebSearchResults } from '../toolOutput.ts'
import { readPublicUrl, readableUrl } from './publicWeb/index.ts'
import { toWebResult } from './publicWeb/results.ts'
import { jsonPayload, postText, responseErrorMessage } from './publicWeb/transport.ts'

/**
 * Kimi Code's own web services (not the Kimi Open Platform `/v1/tools/*` API):
 * - Search: POST https://api.kimi.com/coding/v1/search with `{ text_query, search_mode, links_num }`.
 *   `links` mode returns titles, URLs and snippets; `context` mode lets the gateway fetch page
 *   bodies (matching `need_content`). Results come from `search_results`.
 * - Fetch: POST https://api.kimi.com/coding/v1/fetch with `{ url }` and `Accept: text/markdown`;
 *   a successful response is Markdown text. Any failure falls back to Craft's local reader.
 *
 * Both endpoints are fixed allowlisted Kimi Code endpoints; neither a search result URL nor a
 * stored config can redirect the request. The Kimi Code API key is sent only in the Authorization
 * header to these Kimi Code endpoints. When fetching falls back to the local reader, the target URL
 * is requested directly with no Authorization header and never sees the Kimi Code key.
 */

export const KIMI_CODE_SEARCH_URL = 'https://api.kimi.com/coding/v1/search'
export const KIMI_CODE_FETCH_URL = 'https://api.kimi.com/coding/v1/fetch'

const KimiSearchResultSchema = z.object({
  title: z.string().nullish(),
  url: z.string().nullish(),
  snippet: z.string().nullish(),
  content: z.string().nullish(),
  site_name: z.string().nullish(),
  date: z.string().nullish(),
})
const KimiSearchResponseSchema = z.object({
  search_results: z.array(z.unknown()).default([]),
})

function requestHeaders(apiKey: string): Record<string, string> {
  return {
    'User-Agent': KAIWU_USER_AGENT,
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
}

/** Maps Kimi `search_results` into Craft's shared concise result shape, dropping non-http URLs. */
export function parseKimiSearchResponse(data: unknown, count: number, needContent: boolean) {
  const parsed = KimiSearchResponseSchema.safeParse(jsonPayload(data))
  if (!parsed.success) throw new Error('Kimi Code web search returned an invalid response')
  const results: RawWebResult[] = []
  for (const entry of parsed.data.search_results) {
    if (results.length >= count) break
    const item = KimiSearchResultSchema.safeParse(entry)
    if (!item.success) continue
    const content = item.data.content?.trim() ?? ''
    const snippet = item.data.snippet?.trim() ?? ''
    const mapped = toWebResult({
      title: item.data.title,
      url: item.data.url,
      text: snippet || (needContent ? content : ''),
      date: item.data.date,
    })
    if (!mapped) continue
    const site = item.data.site_name?.trim()
    if (site) mapped.site_name = site
    if (needContent) mapped.content = content || mapped.content
    results.push(mapped)
  }
  return shapeWebSearchResults(results, needContent)
}

/** Kimi Code web search with Craft's network retry and no public-search fallback. */
export async function searchKimiWeb(
  apiKey: string,
  query: string,
  count: number,
  needContent: boolean,
  retry: NetworkRetryHooks,
): Promise<unknown> {
  const key = apiKey.trim()
  if (!key) throw new Error('Kimi Code API key is required for web search')
  const requested = clampWebCount(count)
  const response = await withNetworkRetry(() => postText({
    url: KIMI_CODE_SEARCH_URL,
    headers: requestHeaders(key),
    data: {
      text_query: query,
      search_mode: needContent ? 'context' : 'links',
      links_num: requested,
    },
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: TOOL_READ_TIMEOUT_MS,
  }), retry)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(responseErrorMessage(response.data, `Kimi Code web search failed (HTTP ${response.status})`))
  }
  return parseKimiSearchResponse(response.data, requested, needContent)
}

function titleFromMarkdown(markdown: string): string {
  const match = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(markdown)
  return match?.[1]?.trim() ?? ''
}

async function fetchKimiMarkdown(apiKey: string, url: string, retry: NetworkRetryHooks): Promise<string> {
  const response = await withNetworkRetry(() => postText({
    url: KIMI_CODE_FETCH_URL,
    headers: { ...requestHeaders(apiKey), Accept: 'text/markdown' },
    data: { url },
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: TOOL_READ_TIMEOUT_MS,
  }), retry)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(responseErrorMessage(response.data, `Kimi Code web fetch failed (HTTP ${response.status})`))
  }
  const markdown = typeof response.data === 'string' ? response.data : ''
  if (!markdown.trim()) throw new Error('Kimi Code web fetch returned no content')
  return markdown
}

/** Reads a page through Kimi Code's fetch service, falling back to the keyless local reader. */
export async function readKimiUrl(apiKey: string, rawUrl: string, retry: NetworkRetryHooks): Promise<unknown> {
  const target = readableUrl(rawUrl)
  const key = apiKey.trim()
  if (key) {
    try {
      const markdown = await fetchKimiMarkdown(key, target, retry)
      return shapeWebPage(titleFromMarkdown(markdown), markdown)
    } catch (error) {
      if (retry.signal?.aborted) throw error
      // Official Kimi Code falls back to a direct local fetch when its fetch service fails.
    }
  }
  return readPublicUrl(target, retry)
}
