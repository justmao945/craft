import type { RawWebResult } from '../../toolOutput.ts'
import { decodeEntities } from './reader.ts'

/** Shared result shaping and consensus merge for the keyless public search engines. */

function normalizeHttpUrl(raw: string | null | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return url.toString()
  } catch {
    return undefined
  }
}

function plainText(raw: string | null | undefined): string {
  if (!raw) return ''
  return decodeEntities(raw.replace(/<[^>]*>/g, ' '))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Normalizes one engine hit into the shared RawWebResult shape, dropping non-http URLs. */
export function toWebResult(input: {
  title?: string | null
  url?: string | null
  text?: string | null
  date?: string | null
}): RawWebResult | undefined {
  const url = normalizeHttpUrl(input.url)
  if (!url) return undefined
  const text = plainText(input.text)
  const title = plainText(input.title) || url
  let date = input.date?.trim() || undefined
  if (date) {
    const parsed = Date.parse(date)
    if (Number.isFinite(parsed)) date = new Date(parsed).toISOString()
  }
  const site = new URL(url).hostname.replace(/^www\./, '')
  return {
    title,
    url,
    snippet: text,
    summary: text,
    content: text,
    site_name: site,
    ...(date ? { date } : {}),
  }
}

function dedupKey(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    let path = url.pathname
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
    return `${host}${path}${url.search}`
  } catch {
    return rawUrl
  }
}

/** Merges engine result lists by URL consensus, then best rank, then first-seen order. */
export function mergeSearchResults(lists: readonly (readonly RawWebResult[] | undefined)[], limit: number): RawWebResult[] {
  const merged = new Map<string, { result: RawWebResult; engines: number; bestRank: number; order: number }>()
  for (const list of lists) {
    if (!list) continue
    for (const [rank, result] of list.entries()) {
      const key = dedupKey(result.url)
      const existing = merged.get(key)
      if (!existing) {
        merged.set(key, { result: { ...result }, engines: 1, bestRank: rank, order: merged.size })
        continue
      }
      existing.engines += 1
      if (rank < existing.bestRank) {
        existing.bestRank = rank
        existing.result.title = result.title
        existing.result.url = result.url
      }
      if (result.snippet.length > existing.result.snippet.length) existing.result.snippet = result.snippet
      if (result.summary.length > existing.result.summary.length) existing.result.summary = result.summary
      if (result.content.length > existing.result.content.length) existing.result.content = result.content
      existing.result.date ??= result.date
      existing.result.site_name ??= result.site_name
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.engines - a.engines || a.bestRank - b.bestRank || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.result)
}
