import { CapacitorHttp } from '@capacitor/core'
import { z } from 'zod'
import { DEEPSEEK_API_ORIGIN } from '../native/craft'
import type { AgentConfig } from '../types'
import { ModelErrorSchema } from './modelClient'

/**
 * The agent's web access: DeepSeek's Search & Fetch APIs. The conversational server tools
 * (deepseek_web_search / deepseek_read_url) cannot be combined with function calling, so the
 * agent calls these raw JSON APIs as its own web_search / read_url tools instead.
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

/** Bearer JSON POST on the native stack, as the buffered chat request. */
async function call(config: AgentConfig, path: string, data: Record<string, unknown>): Promise<unknown> {
  const response = await CapacitorHttp.post({
    url: `${DEEPSEEK_API_ORIGIN}${path}`,
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    data,
  })
  if (response.status < 200 || response.status >= 300) {
    const apiError = ModelErrorSchema.safeParse(response.data)
    throw new Error(apiError.success ? apiError.data.error.message : `DeepSeek tool request failed (${response.status})`)
  }
  return response.data
}

/** Web results with model-oriented summaries; page text only on request, capped at 4000 chars each. */
export async function webSearch(config: AgentConfig, query: string, count: number, needContent: boolean) {
  const payload = SearchResponseSchema.parse(await call(config, '/v1/tools/search', { query, count, need_content: needContent }))
  return {
    results: payload.results.map((result) => ({
      title: result.title, url: result.url, snippet: result.snippet, summary: result.summary,
      siteName: result.site_name ?? undefined, date: result.date ?? undefined,
      ...(needContent ? { content: capText(result.content, 4000) } : {}),
    })),
  }
}

/** One page as Markdown, capped at 8000 characters. */
export async function readUrl(config: AgentConfig, url: string) {
  const page = FetchResponseSchema.parse(await call(config, '/v1/tools/fetch', { url }))
  return { title: page.title, content: capText(page.content, 8000) }
}
