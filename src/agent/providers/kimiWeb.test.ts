import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { kimiCodeProvider } from './kimi.ts'

const originalFetch = globalThis.fetch
const SEARCH_URL = 'https://api.kimi.com/coding/v1/search'
const FETCH_URL = 'https://api.kimi.com/coding/v1/fetch'
const PAGE_URL = 'https://example.com/page'

interface FetchCall {
  url: string
  init: RequestInit | undefined
}

function stubFetch(handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>): FetchCall[] {
  const calls: FetchCall[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
  return calls
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function headersOf(init: RequestInit | undefined): Headers {
  return new Headers(init?.headers)
}

function bodyOf(init: RequestInit | undefined): unknown {
  assert.equal(typeof init?.body, 'string')
  return JSON.parse(init.body)
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('Kimi Code web search', () => {
  it('searches the official /coding/v1/search endpoint with the saved key and shapes context results', async () => {
    const calls = stubFetch(async () => jsonResponse({
      search_results: [
        {
          title: 'First result',
          url: 'https://example.com/first',
          snippet: 'Snippet <b>one</b>',
          content: 'Full page body',
          site_name: 'Example',
          date: '2026-06-01',
        },
        { title: 'Bad scheme', url: 'javascript:alert(1)', snippet: 'ignored' },
        { title: 'Second result', url: 'https://example.com/second', snippet: 'Second snippet', content: '' },
      ],
    }))

    const result = await kimiCodeProvider.web.search('kimi-secret-key', 'kimi code web search', 2, true, {}) as {
      results: Array<Record<string, unknown>>
    }

    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, SEARCH_URL)
    assert.equal(calls[0].init?.method, 'POST')
    const headers = headersOf(calls[0].init)
    assert.equal(headers.get('authorization'), 'Bearer kimi-secret-key')
    assert.equal(headers.get('content-type'), 'application/json')
    assert.equal(headers.get('user-agent'), 'KaiwuCraft/0.1')
    assert.deepEqual(bodyOf(calls[0].init), {
      text_query: 'kimi code web search',
      search_mode: 'context',
      links_num: 2,
    })
    assert.equal(result.results.length, 2)
    assert.deepEqual(result.results[0], {
      title: 'First result',
      url: 'https://example.com/first',
      snippet: 'Snippet one',
      summary: 'Snippet one',
      siteName: 'Example',
      date: '2026-06-01T00:00:00.000Z',
      content: 'Full page body',
    })
    assert.equal(result.results[1].title, 'Second result')
    assert.equal(result.results[1].content, 'Second snippet')
    assert.equal(calls.some((call) => call.url !== SEARCH_URL), false)
  })

  it('uses links mode and omits content when need_content is false', async () => {
    const calls = stubFetch(async () => jsonResponse({
      search_results: [
        { title: 'A', url: 'https://example.com/a', snippet: 'A snippet', content: 'not requested' },
        { title: 'B', url: 'https://example.com/b', snippet: 'B snippet' },
        { title: 'C', url: 'https://example.com/c', snippet: 'C snippet' },
      ],
    }))

    const result = await kimiCodeProvider.web.search('key', 'query', 2, false, {}) as {
      results: Array<Record<string, unknown>>
    }

    assert.deepEqual(bodyOf(calls[0].init), {
      text_query: 'query',
      search_mode: 'links',
      links_num: 2,
    })
    assert.equal(result.results.length, 2)
    assert.equal('content' in result.results[0], false)
  })

  it('returns an empty result list for an empty search response', async () => {
    stubFetch(async () => jsonResponse({ search_results: [] }))
    const result = await kimiCodeProvider.web.search('key', 'nothing', 5, false, {})
    assert.deepEqual(result, { results: [] })
  })

  it('surfaces Kimi HTTP errors without retrying provider errors', async () => {
    let retries = 0
    const calls = stubFetch(async () => jsonResponse({ error: { message: 'search failed upstream' } }, 502))
    await assert.rejects(
      kimiCodeProvider.web.search('key', 'query', 5, false, { onRetry: () => { retries += 1 } }),
      /search failed upstream/,
    )
    assert.equal(calls.length, 1)
    assert.equal(retries, 0)
  })

  it('reports the status when the Kimi error body is empty', async () => {
    stubFetch(async () => new Response('', { status: 401 }))
    await assert.rejects(kimiCodeProvider.web.search('key', 'query', 5, false, {}), /HTTP 401/)
  })

  it('retries Kimi transport failures through NetworkRetry', { timeout: 10_000 }, async () => {
    let attempts = 0
    const calls = stubFetch(async () => {
      attempts += 1
      if (attempts === 1) throw new TypeError('network down')
      return jsonResponse({ search_results: [{ title: 'Recovered', url: 'https://example.com/r', snippet: 'ok' }] })
    })
    let retries = 0
    const result = await kimiCodeProvider.web.search('key', 'retry me', 1, false, {
      onRetry: () => { retries += 1 },
    }) as { results: Array<{ title: string }> }
    assert.equal(calls.length, 2)
    assert.equal(retries, 1)
    assert.equal(result.results[0]?.title, 'Recovered')
  })

  it('requires a saved Kimi key for search before any request', async () => {
    const calls = stubFetch(async () => jsonResponse({ search_results: [] }))
    await assert.rejects(kimiCodeProvider.web.search('   ', 'query', 5, false, {}), /API key/)
    assert.equal(calls.length, 0)
  })
})

describe('Kimi Code page fetch', () => {
  it('posts the URL to the official /coding/v1/fetch endpoint and accepts markdown', async () => {
    const calls = stubFetch(async () => new Response('# Page Heading\n\nBody **text**.', {
      status: 200,
      headers: { 'content-type': 'text/markdown' },
    }))

    const page = await kimiCodeProvider.web.read('kimi-secret-key', PAGE_URL, {}) as {
      title: string
      content: string
    }

    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, FETCH_URL)
    assert.equal(calls[0].init?.method, 'POST')
    const headers = headersOf(calls[0].init)
    assert.equal(headers.get('authorization'), 'Bearer kimi-secret-key')
    assert.equal(headers.get('accept'), 'text/markdown')
    assert.equal(headers.get('content-type'), 'application/json')
    assert.equal(headers.get('user-agent'), 'KaiwuCraft/0.1')
    assert.deepEqual(bodyOf(calls[0].init), { url: PAGE_URL })
    assert.deepEqual(page, {
      title: 'Page Heading',
      content: '# Page Heading\n\nBody **text**.',
    })
  })

  it('falls back to the local reader without sending the Kimi key to the page URL', async () => {
    const html = '<!doctype html><html><head><title>Local Page</title></head>'
      + '<body><article><h1>Local</h1><p>Readable local body.</p></article></body></html>'
    const calls = stubFetch(async (url) => {
      if (url === FETCH_URL) return new Response('upstream unavailable', { status: 503 })
      if (url === PAGE_URL) return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
      throw new Error(`unexpected URL ${url}`)
    })

    const page = await kimiCodeProvider.web.read('kimi-secret-key', PAGE_URL, {}) as {
      title: string
      content: string
    }

    assert.equal(calls.length, 2)
    assert.equal(calls[0].url, FETCH_URL)
    assert.equal(headersOf(calls[0].init).get('authorization'), 'Bearer kimi-secret-key')
    assert.equal(calls[1].url, PAGE_URL)
    assert.equal(calls[1].init?.method, 'GET')
    assert.equal(headersOf(calls[1].init).get('authorization'), null)
    assert.equal(calls[1].url.includes('kimi-secret-key'), false)
    assert.equal(JSON.stringify(calls[1].init?.headers ?? {}).includes('kimi-secret-key'), false)
    assert.equal(page.title, 'Local Page')
    assert.match(page.content, /Readable local body/)
  })

  it('uses the local reader directly when no Kimi key is saved', async () => {
    const html = '<!doctype html><html><head><title>No Key</title></head><body><p>Direct local page.</p></body></html>'
    const calls = stubFetch(async () => new Response(html, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }))
    const page = await kimiCodeProvider.web.read('', PAGE_URL, {}) as { title: string }
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, PAGE_URL)
    assert.equal(headersOf(calls[0].init).get('authorization'), null)
    assert.equal(page.title, 'No Key')
  })

  it('rejects non-http and private URLs before requesting Kimi or the page', async () => {
    const calls = stubFetch(async () => new Response('', { status: 200 }))
    await assert.rejects(kimiCodeProvider.web.read('kimi-secret-key', 'file:///etc/passwd', {}), /Only http/)
    await assert.rejects(kimiCodeProvider.web.read('kimi-secret-key', 'http://127.0.0.1/secret', {}), /Local and private/)
    assert.equal(calls.length, 0)
  })
})
