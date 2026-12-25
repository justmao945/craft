import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { modelInfo, normalizeEffort, normalizeModelSettings, providerInfo, providerList, resolveAgentConfig } from '../../shared/providers.ts'
import type { AgentConfig } from '../../shared/types.ts'
import type { ModelMessage } from '../context.ts'
import { deepseekProvider } from './deepseek.ts'
import { kimiCodeProvider } from './kimi.ts'
import { opencodeGoProvider } from './opencode.ts'
import { normalizeImageDataUrl, parseImageDataUrl } from './image.ts'
import { readPublicUrl } from './publicWeb/index.ts'
import { decodeMcpToolOutput } from './publicWeb/mcp.ts'
import { parseExaMcpOutput, parseKeenableSearch, parseParallelMcpOutput } from './publicWeb/engines.ts'
import { decodeEntities, extractReadableHtml } from './publicWeb/reader.ts'
import { mergeSearchResults } from './publicWeb/results.ts'
import type { ToolList } from './types.ts'

const tools: ToolList = [
  { type: 'function', function: { name: 'web', description: 'Search the web and read URLs.', parameters: { type: 'object', properties: {} } } },
]

const deepseekConfig: AgentConfig = resolveAgentConfig(normalizeModelSettings({
  routes: {
    chat: { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' },
    development: { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' },
    tasks: { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' },
    subagent: { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' },
  },
  apiKeys: { deepseek: 'ds-key' },
}), 'chat')

const opencodeConfig: AgentConfig = resolveAgentConfig(normalizeModelSettings({
  routes: {
    chat: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'max' },
    development: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'max' },
    tasks: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'max' },
    subagent: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'max' },
  },
  apiKeys: { 'opencode-go': 'oc-key' },
}), 'chat')

const kimiConfig: AgentConfig = resolveAgentConfig(normalizeModelSettings({
  routes: {
    chat: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'max' },
    development: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'max' },
    tasks: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'high' },
    subagent: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'max' },
  },
  apiKeys: { 'kimi-code': 'kimi-key' },
}), 'chat')

describe('provider catalog', () => {
  it('exposes providers with their model catalogs and capabilities', () => {
    assert.deepEqual(providerList().map((provider) => provider.id), ['deepseek', 'opencode-go', 'kimi-code'])
    const deepseek = providerInfo('deepseek')
    assert.deepEqual(deepseek.models.map((model) => model.id), ['deepseek-flash'])
    assert.equal(deepseek.models[0].defaultEffort, 'high')
    assert.deepEqual([...deepseek.models[0].efforts], ['none', 'low', 'high', 'max'])
    assert.equal(deepseek.capabilities.web, 'deepseek')
    assert.equal(deepseek.capabilities.speech, true)
    assert.equal(deepseek.capabilities.balance, true)
    assert.equal(deepseek.capabilities.usage, false)
    const opencode = providerInfo('opencode-go')
    assert.deepEqual(opencode.models.map((model) => model.id), ['deepseek-v4.1-flash'])
    assert.equal(opencode.baseUrl, 'https://opencode.ai/inference/go/openai/v1/chat/completions')
    assert.equal(opencode.capabilities.web, 'public')
    assert.equal(opencode.capabilities.speech, false)
    assert.equal(opencode.capabilities.balance, false)
    assert.equal(opencode.capabilities.usage, true)
    assert.equal(opencode.usageUrl, 'https://opencode.ai/inference/go/v1/usage')
    assert.equal(opencode.usageTransport, undefined)
    assert.equal(normalizeEffort('opencode-go', 'deepseek-v4.1-flash', 'none'), 'high')
    assert.equal(normalizeEffort('opencode-go', 'deepseek-v4.1-flash', 'low'), 'low')
    assert.equal(normalizeEffort('deepseek', 'deepseek-flash', 'none'), 'none')
    assert.equal(providerInfo('unknown').id, 'deepseek')
  })

  it('exposes Kimi Code K3.1 Pro and K3.2 Flash from the official catalog', () => {
    const kimi = providerInfo('kimi-code')
    assert.equal(kimi.name, 'Kimi Code')
    assert.equal(kimi.baseUrl, 'https://api.kimi.com/coding/v1/chat/completions')
    assert.equal(kimi.keyUrl, 'https://www.kimi.com/code/console')
    assert.equal(kimi.capabilities.web, 'kimi')
    assert.equal(kimi.capabilities.speech, false)
    assert.equal(kimi.capabilities.balance, false)
    assert.equal(kimi.capabilities.usage, true)
    assert.equal(kimi.usageUrl, 'https://api.kimi.com/coding/v1/usages')
    assert.equal(kimi.usageTransport, 'native')
    for (const id of ['k3.1-pro', 'k3.2-flash']) {
      const model = modelInfo('kimi-code', id)
      assert.equal(model.id, id)
      assert.equal(model.wireModel, id)
      assert.equal(model.contextWindow, 1_048_576)
      assert.deepEqual([...model.efforts], ['low', 'high', 'max'])
      assert.equal(model.defaultEffort, 'high')
      assert.equal(model.vision, true)
      assert.equal(model.tools, true)
      assert.deepEqual(model.pricing, id === 'k3.1-pro'
        ? { currency: 'CNY', cacheHit: 1.3, cacheMiss: 13, output: 68, peakMultiplier: 1 }
        : { currency: 'CNY', cacheHit: 0.04, cacheMiss: 2, output: 8, peakMultiplier: 1 })
      assert.equal(model.pricing?.webRequestFee, undefined)
    }
    assert.equal(normalizeEffort('kimi-code', 'k3.1-pro', 'none'), 'high')
    assert.equal(normalizeEffort('kimi-code', 'k3.1-pro', 'low'), 'low')
    assert.equal(normalizeEffort('kimi-code', 'k3.2-flash', 'max'), 'max')
  })
})

describe('provider chat wire compatibility', () => {
  it('replays reasoning_content and empty tool-call content for DeepSeek without tool_choice', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'You are Craft.' },
      { role: 'latest_reminder', content: '2026-12-22,Tuesday,,App,English' },
      { role: 'user', content: 'Check the news' },
      {
        role: 'assistant',
        content: null,
        reasoning_content: 'I should search first.',
        tool_calls: [{ id: 'call-1', function: { name: 'web', arguments: '{"action":"search","query":"news"}' } }],
      },
      { role: 'tool', tool_call_id: 'call-1', content: '{"results":[]}' },
    ]
    const body = deepseekProvider.chatBody(deepseekConfig, messages, tools, '- [ ] Verify sources') as {
      model: string
      messages: Array<Record<string, unknown>>
      tools?: unknown[]
      tool_choice?: unknown
      reasoning_effort?: string
    }
    assert.equal(body.model, 'deepseek-flash')
    assert.equal(body.reasoning_effort, 'high')
    assert.equal(body.tools?.length, 1)
    assert.equal('tool_choice' in body, false)
    assert.equal(body.messages[1].role, 'latest_reminder')
    assert.match(String(body.messages[0].content), /available_tools/)
    const assistant = body.messages[3]
    assert.equal(assistant.content, '.')
    assert.equal(assistant.reasoning_content, 'I should search first.')
    assert.deepEqual((assistant.tool_calls as Array<{ type: string }>)[0].type, 'function')
    assert.match(String(body.messages.at(-1)?.content), /<todo>/)
  })

  it('merges latest_reminder for OpenCode and converts DeepSeek file ids to a placeholder', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'You are Craft.' },
      { role: 'latest_reminder', content: '2026-12-22,Tuesday,,App,English' },
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi', reasoning_content: 'Greeting.' },
      {
        role: 'user',
        content: [
          { type: 'file', file_id: 'file-api-old' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ],
      },
    ]
    const body = opencodeGoProvider.chatBody(opencodeConfig, messages, tools) as {
      model: string
      messages: Array<Record<string, unknown>>
      tool_choice?: unknown
    }
    assert.equal(body.model, 'deepseek-v4.1-flash')
    assert.equal('tool_choice' in body, false)
    assert.equal(body.messages[1].role, 'user')
    assert.equal(body.messages[1].content, '2026-12-22,Tuesday,,App,English\n\nHello')
    assert.equal(body.messages[2].reasoning_content, 'Greeting.')
    const parts = body.messages[3].content as Array<{ type: string; text?: string; image_url?: { url: string } }>
    assert.equal(parts[0].type, 'text')
    assert.match(parts[0].text ?? '', /unavailable through OpenCode Go/)
    assert.equal(parts[1].type, 'image_url')
    assert.equal(parts[1].image_url?.url, 'data:image/png;base64,AAAA')
  })

  it('sends Kimi Code headers, resolved model, tools, reasoning and image wire shape', async () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'You are Craft.' },
      { role: 'latest_reminder', content: '2026-12-23,Wednesday,,App,English' },
      { role: 'user', content: 'Inspect this image' },
      {
        role: 'assistant',
        content: null,
        reasoning_content: 'I should inspect the screenshot.',
        tool_calls: [{ id: 'call-1', function: { name: 'web', arguments: '{"action":"read","url":"https://example.com"}' } }],
      },
      { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true}' },
      {
        role: 'user',
        content: [
          { type: 'file', file_id: 'file-api-old' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ],
      },
    ]
    const body = kimiCodeProvider.chatBody(kimiConfig, messages, tools, '- [ ] Verify image') as {
      model: string
      messages: Array<Record<string, unknown>>
      tools?: unknown[]
      tool_choice?: unknown
      reasoning_effort?: string
    }
    assert.equal(body.model, 'k3.1-pro')
    assert.equal(body.reasoning_effort, 'max')
    assert.equal(body.tools?.length, 1)
    assert.equal(body.tool_choice, 'auto')
    assert.equal(body.messages[0].role, 'system')
    assert.equal(body.messages[1].role, 'user')
    assert.match(String(body.messages[1].content), /2026-12-23/)
    const assistant = body.messages.find((message) => message.role === 'assistant')
    assert.ok(assistant)
    assert.equal(assistant.content, null)
    assert.equal(assistant.reasoning_content, 'I should inspect the screenshot.')
    const imageMessage = body.messages.find((message) => Array.isArray(message.content))
    assert.ok(imageMessage)
    const parts = imageMessage.content as Array<{ type: string; text?: string; image_url?: { url: string } }>
    assert.equal(parts[0].type, 'text')
    assert.match(parts[0].text ?? '', /unavailable through Kimi Code/)
    assert.equal(parts[1].type, 'image_url')
    assert.equal(parts[1].image_url?.url, 'data:image/png;base64,AAAA')
    assert.deepEqual(kimiCodeProvider.chatHeaders('general'), { 'User-Agent': 'KaiwuCraft/0.1' })
    assert.equal(kimiCodeProvider.speech, undefined)
    const uploaded = await kimiCodeProvider.uploadImage(kimiConfig, 'data:image/png;base64,AAAA')
    assert.deepEqual(uploaded, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } })
  })

  it('uses a different resolved wire model for Kimi K3.2 Flash', () => {
    const body = kimiCodeProvider.chatBody(
      resolveAgentConfig(normalizeModelSettings({
        routes: {
          chat: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' },
          development: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' },
          tasks: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' },
          subagent: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' },
        },
      }), 'chat'),
      [{ role: 'user', content: 'Hello' }],
      [],
    ) as { model: string; reasoning_effort: string }
    assert.equal(body.model, 'k3.2-flash')
    assert.equal(body.reasoning_effort, 'high')
  })

  it('sends OpenCode identity/session headers and keeps DeepSeek headers empty', () => {
    assert.deepEqual(opencodeGoProvider.chatHeaders('general'), {
      'User-Agent': 'KaiwuCraft/0.1',
      'x-opencode-session': 'general',
    })
    assert.deepEqual(deepseekProvider.chatHeaders('general'), {})
    assert.equal(opencodeGoProvider.speech, undefined)
    assert.equal(deepseekProvider.speech !== undefined, true)
  })
})

describe('image normalization', () => {
  it('validates image data URLs and leaves them untouched without a DOM', async () => {
    const tiny = 'data:image/png;base64,AAAA'
    assert.equal(await normalizeImageDataUrl(tiny), tiny)
    assert.deepEqual(parseImageDataUrl('data:image/webp;base64,AAAA'), {
      mime: 'image/webp',
      base64: 'AAAA',
      extension: 'webp',
    })
    await assert.rejects(normalizeImageDataUrl('data:image/svg+xml;base64,AAAA'), /JPEG, PNG, GIF or WebP/)
  })
})

describe('keyless public web helpers', () => {
  it('maps Keenable JSON into concise web results and drops non-http URLs', () => {
    const results = parseKeenableSearch({
      results: [
        {
          title: 'DeepSeek <b>news</b>',
          url: 'https://www.example.com/article/',
          snippet: 'Read [docs](https://docs.example.com) &amp; more',
          description: 'ignored',
          published_at: '2026-12-21T16:18:31Z',
        },
        { title: 'bad', url: 'javascript:alert(1)', snippet: 'nope' },
      ],
    })
    assert.equal(results.length, 1)
    assert.equal(results[0].title, 'DeepSeek news')
    assert.equal(results[0].snippet, 'Read docs & more')
    assert.equal(results[0].summary, 'Read docs & more')
    assert.equal(results[0].site_name, 'example.com')
    assert.equal(results[0].date, '2026-12-21T16:18:31.000Z')
  })

  it('reads MCP JSON-RPC results from SSE or JSON and surfaces protocol/tool errors', () => {
    const sse = `event: message\ndata: ${JSON.stringify({
      jsonrpc: '2.0',
      id: 'req-1',
      result: { content: [{ type: 'text', text: 'ok' }] },
    })}\n\n`
    const result = decodeMcpToolOutput(sse, 'req-1', 'Exa MCP')
    assert.deepEqual(result.texts, ['ok'])
    assert.throws(
      () => decodeMcpToolOutput(JSON.stringify({ jsonrpc: '2.0', id: 'req-2', error: { code: -32000, message: 'rate limited' } }), 'req-2', 'Parallel MCP'),
      /Parallel MCP error: rate limited/,
    )
    assert.throws(
      () => decodeMcpToolOutput({ jsonrpc: '2.0', id: 'req-3', result: { isError: true, content: [{ type: 'text', text: 'bad query' }] } }, 'req-3', 'Exa MCP'),
      /Exa MCP returned an error: bad query/,
    )
  })

  it('parses Exa MCP text sections separated by blank lines or horizontal rules', () => {
    const text = [
      'Title: First result', 'URL: https://www.example.com/a/', 'Published: 2026-12-21T00:00:00.000Z',
      'Author: N/A', 'Highlights:', 'First <b>snippet</b>',
      '', '---', '',
      'Title: Second result', 'URL: https://example.com/b', 'Published: N/A', 'Highlights:', 'Second text',
      '', 'Title: Bad result', 'URL: javascript:alert(1)', 'Highlights:', 'bad',
    ].join('\n')
    const results = parseExaMcpOutput({ texts: [text] })
    assert.equal(results.length, 2)
    assert.equal(results[0].title, 'First result')
    assert.equal(results[0].url, 'https://www.example.com/a/')
    assert.equal(results[0].snippet, 'First snippet')
    assert.equal(results[0].date, '2026-12-21T00:00:00.000Z')
    assert.equal(results[1].title, 'Second result')
    assert.equal(results[1].date, undefined)
  })

  it('parses Parallel MCP structuredContent and JSON text payloads', () => {
    const payload = {
      results: [
        { url: 'https://example.com/p', title: 'Parallel hit', publish_date: '2026-12-21', excerpts: ['one', 'two'] },
        { url: 'ftp://example.com/bad', title: 'Bad link' },
      ],
    }
    const structured = parseParallelMcpOutput({ structuredContent: payload, texts: [] })
    assert.equal(structured.length, 1)
    assert.equal(structured[0].title, 'Parallel hit')
    assert.equal(structured[0].snippet, 'one two')
    assert.equal(structured[0].date, '2026-12-21T00:00:00.000Z')
    const fromText = parseParallelMcpOutput({ texts: [JSON.stringify(payload)] })
    assert.deepEqual(fromText, structured)
  })

  it('merges results by engine consensus and normalizes duplicate URLs', () => {
    const hit = (url: string, title: string, snippet: string) => ({
      title, url, snippet, summary: snippet, content: snippet,
    })
    const merged = mergeSearchResults([
      [hit('https://www.example.com/a/', 'A1', 'short'), hit('https://example.com/b', 'B', 'b snippet')],
      [hit('https://example.com/a', 'A2', 'longer snippet'), hit('https://example.com/c', 'C', 'c snippet')],
    ], 5)
    assert.deepEqual(merged.map((result) => result.url), [
      'https://www.example.com/a/',
      'https://example.com/b',
      'https://example.com/c',
    ])
    assert.equal(merged[0].snippet, 'longer snippet')
    assert.equal(merged[0].title, 'A1')
  })

  it('rejects private and non-http page URLs before any request', async () => {
    await assert.rejects(readPublicUrl('http://127.0.0.1/secret', {}), /Local and private/)
    await assert.rejects(readPublicUrl('file:///etc/passwd', {}), /Only http/)
  })
})

describe('local HTML reader', () => {
  it('extracts readable Markdown and strips page chrome and scripts', () => {
    const html = `<!doctype html><html><head><title>Docs &amp; Guide</title>
      <style>.x{color:red}</style><script>alert('xss')</script></head>
      <body><nav>Site menu</nav>
      <article><h1>Hello</h1><p>Read <a href="/guide">the guide</a>.</p>
        <ul><li>One</li><li>Two</li></ul><pre>const x = 1 &lt; 2</pre></article>
      <footer>Page footer</footer></body></html>`
    const page = extractReadableHtml(html, 'https://example.com/docs/page')
    assert.equal(page.title, 'Docs & Guide')
    assert.match(page.content, /# Hello/)
    assert.match(page.content, /\[the guide\]\(https:\/\/example\.com\/guide\)/)
    assert.match(page.content, /- One\n- Two/)
    assert.match(page.content, /```\nconst x = 1 < 2\n```/)
    assert.doesNotMatch(page.content, /alert|Site menu|Page footer/)
  })

  it('decodes named and numeric HTML entities', () => {
    assert.equal(decodeEntities('&amp;&lt;&gt;&quot;&#39;&#x4E2D;&#25991;'), '&<>"\'中文')
  })
})
