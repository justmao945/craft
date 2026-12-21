import { z } from 'zod'
import { KAIWU_USER_AGENT } from '../../../shared/providers.ts'
import { CONNECT_TIMEOUT_MS } from '../../network.ts'
import type { RawWebResult } from '../../toolOutput.ts'
import { callMcpTool } from './mcp.ts'
import type { McpToolOutput } from './mcp.ts'
import { toWebResult } from './results.ts'
import { jsonPayload, postText, responseErrorMessage, SEARCH_READ_TIMEOUT_MS } from './transport.ts'

/** The three keyless public search engines. Parallel and Exa are primary MCP services; Keenable's
 *  public JSON endpoint is a rate-limited best-effort fallback. */

const PARALLEL_MCP_URL = 'https://mcp.parallel.ai/mcp'
const EXA_MCP_URL = 'https://mcp.exa.ai/mcp?tools=web_search_exa'
const EXA_SOURCE = 'KaiwuCraft'
const KEENABLE_PUBLIC_SEARCH_URL = 'https://api.keenable.ai/v1/search/public'
const KEENABLE_APP_TITLE = 'KaiwuCraft'

const ParallelResultSchema = z.object({
  url: z.string().nullish(),
  title: z.string().nullish(),
  publish_date: z.string().nullish(),
  published_date: z.string().nullish(),
  excerpts: z.array(z.string()).nullish(),
})
const ParallelStructuredSchema = z.object({ results: z.array(z.unknown()).default([]) })

const ExaResultSchema = z.object({
  title: z.string().nullish(),
  url: z.string().nullish(),
  publishedDate: z.string().nullish(),
  published_date: z.string().nullish(),
  highlights: z.array(z.string()).nullish(),
  summary: z.string().nullish(),
  text: z.string().nullish(),
})
const ExaStructuredSchema = z.object({ results: z.array(z.unknown()).default([]) })

const KeenableResultSchema = z.object({
  title: z.string().nullish(),
  url: z.string().nullish(),
  snippet: z.string().nullish(),
  description: z.string().nullish(),
  published_at: z.string().nullish(),
  acquired_at: z.string().nullish(),
})
const KeenableResponseSchema = z.object({ results: z.array(z.unknown()).default([]) })

/** Parallel's public MCP web_search tool: objective plus the query string, no credentials. */
export async function searchParallel(query: string): Promise<RawWebResult[]> {
  const output = await callMcpTool('Parallel MCP', PARALLEL_MCP_URL, 'web_search', {
    objective: query,
    search_queries: [query],
  }, { 'User-Agent': KAIWU_USER_AGENT })
  return parseParallelMcpOutput(output)
}

export function parseParallelMcpOutput(output: McpToolOutput): RawWebResult[] {
  if (output.structuredContent !== undefined) {
    const parsed = parseParallelPayload(output.structuredContent)
    if (parsed.length) return parsed
  }
  for (const text of output.texts) {
    try {
      const parsed = parseParallelPayload(JSON.parse(text))
      if (parsed.length) return parsed
    } catch {
      // Keep looking for a JSON text block.
    }
  }
  return []
}

function parseParallelPayload(payload: unknown): RawWebResult[] {
  const parsed = ParallelStructuredSchema.safeParse(payload)
  if (!parsed.success) return []
  const results: RawWebResult[] = []
  for (const entry of parsed.data.results) {
    const row = ParallelResultSchema.safeParse(entry)
    if (!row.success) continue
    const excerpts = (row.data.excerpts ?? []).filter((item) => item.trim().length > 0)
    const result = toWebResult({
      title: row.data.title,
      url: row.data.url,
      text: excerpts.join('\n\n'),
      date: row.data.publish_date ?? row.data.published_date,
    })
    if (result) results.push(result)
  }
  return results
}

/** Exa's public MCP web_search_exa tool: highlights in text sections, no credentials. */
export async function searchExa(query: string, count: number): Promise<RawWebResult[]> {
  const output = await callMcpTool('Exa MCP', EXA_MCP_URL, 'web_search_exa', {
    query,
    numResults: count,
  }, { 'x-exa-source': EXA_SOURCE })
  return parseExaMcpOutput(output)
}

export function parseExaMcpOutput(output: McpToolOutput): RawWebResult[] {
  if (output.structuredContent !== undefined) {
    const parsed = parseExaJsonResults(output.structuredContent)
    if (parsed.length) return parsed
  }
  if (!output.texts.length) return []
  return parseExaText(output.texts.join('\n\n'))
}

function exaField(section: string, label: string): string | undefined {
  const match = new RegExp(`(?:^|\\n)${label}:\\s*([^\\n]*)`).exec(section)
  const value = match?.[1]?.trim()
  return value && value !== 'N/A' ? value : undefined
}

function exaTextBody(section: string): string {
  const match = /(?:^|\n)(?:Highlights|Text):\s*([\s\S]*)$/.exec(section)
  const value = match?.[1]?.trim()
  return value && value !== 'N/A' ? value : ''
}

const EXA_SECTION_SPLIT = /\n{2,}(?:---\n{2,})?(?=Title:[^\n]*\n(?:URL|Published|Published Date|Author|Text|Highlights):)/

function parseExaText(raw: string): RawWebResult[] {
  const results: RawWebResult[] = []
  const text = raw.replace(/\r\n?/g, '\n').trim()
  if (!text) return results
  for (const chunk of text.split(EXA_SECTION_SPLIT)) {
    const section = chunk.trim()
    if (!section.startsWith('Title:')) continue
    const result = toWebResult({
      title: exaField(section, 'Title'),
      url: exaField(section, 'URL'),
      text: exaTextBody(section),
      date: exaField(section, 'Published') ?? exaField(section, 'Published Date'),
    })
    if (result) results.push(result)
  }
  return results
}

function parseExaJsonResults(payload: unknown): RawWebResult[] {
  const parsed = ExaStructuredSchema.safeParse(payload)
  if (!parsed.success) return []
  const results: RawWebResult[] = []
  for (const entry of parsed.data.results) {
    const row = ExaResultSchema.safeParse(entry)
    if (!row.success) continue
    const text = [
      row.data.highlights?.join('\n') ?? '',
      row.data.summary ?? '',
      row.data.text ?? '',
    ].find((value) => value.trim()) ?? ''
    const result = toWebResult({
      title: row.data.title,
      url: row.data.url,
      text,
      date: row.data.publishedDate ?? row.data.published_date,
    })
    if (result) results.push(result)
  }
  return results
}

/** Keenable's public JSON endpoint: no account, rate limited per IP; best-effort fallback only. */
export async function searchKeenable(query: string, count: number): Promise<RawWebResult[]> {
  const response = await postText({
    url: KEENABLE_PUBLIC_SEARCH_URL,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Keenable-Title': KEENABLE_APP_TITLE,
    },
    data: { query, max_results: count },
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: SEARCH_READ_TIMEOUT_MS,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(responseErrorMessage(response.data, `Public search failed (${response.status})`))
  }
  return parseKeenableSearch(jsonPayload(response.data))
}

/** Maps Keenable's public search JSON into the shared web-result shape. */
export function parseKeenableSearch(payload: unknown): RawWebResult[] {
  const parsed = KeenableResponseSchema.safeParse(payload)
  if (!parsed.success) return []
  const results: RawWebResult[] = []
  for (const entry of parsed.data.results) {
    const row = KeenableResultSchema.safeParse(entry)
    if (!row.success) continue
    const result = toWebResult({
      title: row.data.title,
      url: row.data.url,
      text: row.data.snippet || row.data.description,
      date: row.data.published_at || row.data.acquired_at,
    })
    if (result) results.push(result)
  }
  return results
}
