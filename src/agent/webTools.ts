import { CapacitorHttp } from '@capacitor/core'
import { z } from 'zod'
import { DEEPSEEK_API_ORIGIN } from '../platform/native'
import type { AgentConfig } from '../shared/types'
import { ModelErrorSchema } from '../shared/modelError'
import { CONNECT_TIMEOUT_MS, NetworkError, TOOL_READ_TIMEOUT_MS, withNetworkRetry } from './network'
import type { NetworkRetryHooks } from './network'

/**
 * The agent's web access: DeepSeek's Search & Fetch APIs. The conversational server tools
 * (deepseek_web_search / deepseek_read_url) cannot be combined with function calling, so the
 * agent calls these raw JSON APIs through its web search/read actions instead.
 */

const SearchResponseSchema = z.object({
  results: z.array(z.object({
    title: z.string().default(''),
    url: z.string(),
    snippet: z.string().default(''),
    summary: z.string().default(''),
    content: z.string().default(''),
    site_name: z.string().nullish(),
    date: z.string().nullish(),
  })),
})
const FetchResponseSchema = z.object({ title: z.string().default(''), content: z.string().default('') })

/** Bounds one page of text handed to the model; the rest is named as truncated. */
function capText(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…[truncated ${text.length - limit} characters]` : text
}

/** Bearer JSON POST on the native stack, as the buffered chat request. A transport failure is retried
 *  through `retry`, which also carries the run's stop. */
async function call(config: AgentConfig, path: string, data: Record<string, unknown>, retry: NetworkRetryHooks): Promise<unknown> {
  const response = await withNetworkRetry(() => CapacitorHttp.post({
    url: `${DEEPSEEK_API_ORIGIN}${path}`,
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    data,
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: TOOL_READ_TIMEOUT_MS,
  }).catch((error: unknown) => { throw new NetworkError(error instanceof Error ? error.message : String(error)) }), retry)
  if (response.status < 200 || response.status >= 300) {
    const apiError = ModelErrorSchema.safeParse(response.data)
    throw new Error(apiError.success ? apiError.data.error.message : `DeepSeek tool request failed (${response.status})`)
  }
  return response.data
}

/** Web results with model-oriented summaries; page text only on request, capped at 4000 chars each. */
export async function webSearch(config: AgentConfig, query: string, count: number, needContent: boolean, retry: NetworkRetryHooks) {
  const payload = SearchResponseSchema.parse(await call(config, '/v1/tools/search', { query, count, need_content: needContent }, retry))
  return {
    results: payload.results.map((result) => ({
      title: result.title, url: result.url, snippet: result.snippet, summary: result.summary,
      siteName: result.site_name ?? undefined, date: result.date ?? undefined,
      ...(needContent ? { content: capText(result.content, 4000) } : {}),
    })),
  }
}

/** One page as Markdown, capped at 8000 characters. */
export async function readUrl(config: AgentConfig, url: string, retry: NetworkRetryHooks) {
  const page = FetchResponseSchema.parse(await call(config, '/v1/tools/fetch', { url }, retry))
  return { title: page.title, content: capText(page.content, 8000) }
}
