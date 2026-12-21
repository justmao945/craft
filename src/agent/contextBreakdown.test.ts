import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildContextBreakdown, wireMessagesWithPlan, wireSystemContent } from './contextBreakdown.ts'
import type { ModelMessage } from './context.ts'

const tools = [
  { type: 'function', function: { name: 'web', description: 'Search the web', parameters: { type: 'object' } } },
  { type: 'function', function: { name: 'file', description: 'Read and write files', parameters: { type: 'object' } } },
]

describe('context breakdown', () => {
  it('splits system, tools, plan, dialogue, tool traffic, compaction and attachments', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'You are Kaiwu Craft, a patient assistant. '.repeat(30) },
      { role: 'latest_reminder', content: '2026-12-20,Sunday,,App,中文' },
      { role: 'user', content: '请帮我查一下当前的天气。' },
      {
        role: 'assistant', content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'web', arguments: '{"q":"weather"}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: JSON.stringify({ results: 'sunny, 21 degrees'.repeat(30) }) },
      { role: 'user', content: '[Context compacted] Earlier conversation is summarized below.\n<context-digest>old</context-digest>' },
      { role: 'user', content: [{ type: 'text', text: 'Look at this screenshot' }, { type: 'file', file_id: 'file-api-123' }] },
      { role: 'assistant', content: 'Here is the answer.' },
    ]
    const plan = '1/2 completed\n- [completed] search\n- [in_progress] summarize'
    const breakdown = buildContextBreakdown(messages, tools, plan, 12_345)
    assert.ok(breakdown)
    assert.equal(breakdown.total, 12_345)
    assert.equal(breakdown.parts.reduce((sum, part) => sum + part.tokens, 0), 12_345)
    const ids = breakdown.parts.map((part) => part.id)
    for (const id of ['system', 'tools', 'plan', 'dialogue', 'calls', 'results', 'compaction', 'attachments'] as const) {
      assert.ok(ids.includes(id), `missing ${id}`)
    }
    for (let index = 1; index < breakdown.parts.length; index++) {
      assert.ok(breakdown.parts[index - 1].tokens >= breakdown.parts[index].tokens)
    }
  })

  it('weights inline base64 images by attachment count instead of payload size', () => {
    const make = (payload: string): ModelMessage[] => [
      { role: 'system', content: 'You are Craft.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'describe '.repeat(100) },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${payload}` } },
        ],
      },
    ]
    const small = buildContextBreakdown(make('AAAA'), [], undefined, 10_000)
    const huge = buildContextBreakdown(make('A'.repeat(400_000)), [], undefined, 10_000)
    assert.deepEqual(huge, small)
    assert.ok((small?.parts.find((part) => part.id === 'attachments')?.tokens ?? 0) > 9_000)
  })

  it('returns undefined without a positive token total', () => {
    assert.equal(buildContextBreakdown([], tools, undefined, 0), undefined)
    assert.equal(buildContextBreakdown([], tools, undefined, -5), undefined)
  })

  it('sends a stable wire system prompt and appends the plan at the request tail', () => {
    const content = wireSystemContent('base', tools)
    assert.ok(content.startsWith('base\n\n<available_tools>\n'))
    assert.ok(content.includes('- web: Search the web'))
    assert.ok(!content.includes('<todo>'))
    const messages: ModelMessage[] = [{ role: 'system', content }, { role: 'user', content: 'hello' }]
    const wire = wireMessagesWithPlan(messages, '0/1 completed\n- [pending] one')
    assert.equal(wire.length, 2)
    assert.equal(messages[1].content, 'hello')
    const last = wire[1]
    assert.equal(last.role, 'user')
    if (last.role === 'user' && typeof last.content === 'string') {
      assert.ok(last.content.startsWith('hello\n\n<todo>'))
      assert.ok(last.content.endsWith('</todo>'))
    }
    assert.equal(wireMessagesWithPlan(messages, undefined), messages)
  })
})
