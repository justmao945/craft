import { CONNECT_TIMEOUT_MS, NetworkError, TOOL_READ_TIMEOUT_MS, withNetworkRetry } from '../../network.ts'
import type { NetworkRetryHooks } from '../../network.ts'
import type { RawWebResult } from '../../toolOutput.ts'
import { clampWebCount, shapeWebPage, shapeWebSearchResults } from '../../toolOutput.ts'
import { searchExa, searchKeenable, searchParallel } from './engines.ts'
import { extractReadableHtml } from './reader.ts'
import { mergeSearchResults } from './results.ts'
import { getText } from './transport.ts'

/**
 * Keyless web access for providers without search/fetch services:
 * - Search runs the primary Parallel and Exa public MCP engines concurrently, merging results by
 *   cross-engine consensus. Keenable's public JSON endpoint is tried only when both return
 *   nothing; it is per-IP rate limited and has no account or SLA.
 * - Read fetches the page directly through CapacitorHttp and renders readable text locally,
 *   mirroring omp's local Reader instead of a third-party fetch proxy.
 */

const PUBLIC_WEB_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const SEARCH_SOFT_DEADLINE_MS = 5_000
const SEARCH_HARD_DEADLINE_MS = 20_000
const MAX_READ_BYTES = 2_000_000

function waitUntil(promise: Promise<unknown>, ms: number): Promise<void> {
  const { promise: wait, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, ms)
  const done = () => {
    clearTimeout(timer)
    resolve()
  }
  promise.then(done, done)
  return wait
}

interface SearchOutcome {
  results: (RawWebResult[] | undefined)[]
  failures: unknown[]
}

/** Runs engines concurrently and returns as soon as all settle or the soft deadline leaves results;
 *  without a usable result it waits up to the hard cap for a straggler. */
async function runEngines(engines: (() => Promise<RawWebResult[]>)[]): Promise<SearchOutcome> {
  const results: (RawWebResult[] | undefined)[] = new Array(engines.length)
  const failures: unknown[] = []
  let settled = 0
  const all = Promise.all(engines.map(async (run, index) => {
    try {
      results[index] = await run()
    } catch (error) {
      failures.push(error)
    } finally {
      settled += 1
    }
  }))
  await waitUntil(all, SEARCH_SOFT_DEADLINE_MS)
  if (!results.some((list) => list && list.length > 0) && settled < engines.length) {
    await waitUntil(all, SEARCH_HARD_DEADLINE_MS - SEARCH_SOFT_DEADLINE_MS)
  }
  return { results, failures }
}

function searchFailure(failures: unknown[]): Error {
  const messages = failures.map((error) => error instanceof Error ? error.message : String(error))
  if (failures.length && failures.every((error) => error instanceof NetworkError)) {
    return new NetworkError(messages.join('; '))
  }
  return new Error(`Web search failed${messages.length ? `: ${messages.join('; ')}` : ''}`)
}

async function searchOnce(query: string, requested: number): Promise<RawWebResult[]> {
  const limit = Math.min(10, Math.max(requested, 6))
  const primary = await runEngines([
    () => searchParallel(query),
    () => searchExa(query, limit),
  ])
  const primaryAnswered = primary.results.some((list) => list !== undefined)
  const merged = mergeSearchResults(primary.results, requested)
  if (merged.length) return merged

  // Keenable public JSON is third-party, rate-limited, and not part of omp's automatic chain.
  // Keep it strictly as a fallback after both primary engines returned nothing.
  let keenableAnswered = false
  let keenableResults: RawWebResult[] = []
  try {
    keenableResults = await searchKeenable(query, limit)
    keenableAnswered = true
  } catch (error) {
    primary.failures.push(error)
  }
  if (keenableResults.length) {
    return mergeSearchResults([...primary.results, keenableResults], requested)
  }
  if (primaryAnswered || keenableAnswered) return []
  throw searchFailure(primary.failures)
}

/** Keyless web search through the public engines, with Craft's network retry policy. */
export async function searchPublicWeb(query: string, count: number, needContent: boolean, retry: NetworkRetryHooks): Promise<unknown> {
  const requested = clampWebCount(count)
  const results = await withNetworkRetry(() => searchOnce(query, requested), retry)
  return shapeWebSearchResults(results, needContent)
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!ipv4) return false
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
}

export function readableUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('URL is not valid')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) URLs can be read')
  if (isPrivateHost(url.hostname)) throw new Error('Local and private network URLs cannot be read')
  return url.toString()
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === lower && typeof value === 'string') return value
  }
  return undefined
}

async function fetchPublicPage(url: string): Promise<{ title: string; content: string }> {
  const response = await getText({
    url,
    headers: {
      Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,text/*;q=0.8,*/*;q=0.5',
      'User-Agent': PUBLIC_WEB_USER_AGENT,
    },
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: TOOL_READ_TIMEOUT_MS,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Page request failed (${response.status})`)
  }
  const contentType = headerValue(response.headers, 'content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const raw = typeof response.data === 'string'
    ? response.data
    : response.data === undefined || response.data === null ? '' : JSON.stringify(response.data, null, 2)
  if (raw.length > MAX_READ_BYTES) throw new Error(`Page is too large to read (${raw.length} chars)`)
  if (contentType === 'text/html' || contentType === 'application/xhtml+xml' || (!contentType && /<html|<body|<!doctype/i.test(raw))) {
    return extractReadableHtml(raw, url)
  }
  if (contentType.startsWith('text/') || contentType === 'application/json' || contentType === 'application/xml') {
    return { title: '', content: raw }
  }
  throw new Error(`Cannot read this URL (${contentType || 'unknown content type'})`)
}

/** Fetches one page directly and renders it locally as readable text. */
export async function readPublicUrl(url: string, retry: NetworkRetryHooks): Promise<unknown> {
  const target = readableUrl(url)
  const page = await withNetworkRetry(() => fetchPublicPage(target), retry)
  return shapeWebPage(page.title, page.content)
}
