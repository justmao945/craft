import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { contextChars, decodeContextJsonl, encodeContextJsonl, findCompactionCut, repairModelContext, stampMessage, stripMessageMetadata } from './context.ts'
import type { ModelMessage } from './context.ts'

describe('model context codec and recovery', () => {
  it('round-trips ordered model messages including tool calls', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true}' },
    ]
    assert.deepEqual(decodeContextJsonl(encodeContextJsonl(messages)), messages)
  })

  it('keeps ISO timestamps and round usage in JSONL and strips them from provider messages', () => {
    const at = '2026-12-20T11:22:33.000Z'
    const messages: ModelMessage[] = [
      stampMessage({ role: 'system', content: 'system' }, at),
      stampMessage({ role: 'user', content: 'hello' }, at),
      stampMessage({
        role: 'assistant', content: 'hi',
        usage: { input: 1000, output: 20, cache: 950, cacheRate: 95, cost: 0.00029 },
      }, at),
      stampMessage({ role: 'latest_reminder', content: '2026-12-20,星期日,,App,中文' }, at),
    ]
    const jsonl = encodeContextJsonl(messages)
    assert.match(jsonl, /"at":"2026-12-20T11:22:33.000Z"/)
    assert.match(jsonl, /"cacheRate":95/)
    const decoded = decodeContextJsonl(jsonl)
    assert.equal(decoded[1].at, at)
    assert.equal(decoded[2].role, 'assistant')
    if (decoded[2].role === 'assistant') assert.equal(decoded[2].usage?.cache, 950)
    const wire = decoded.map(stripMessageMetadata)
    assert.ok(wire.every((message) => !('at' in message)))
    assert.ok(wire.every((message) => !('usage' in message)))
    assert.equal(decoded[1].at, at)
  })

  it('drops orphan tool results and fills unanswered tool calls with an error result', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'tool', tool_call_id: 'orphan', content: '{}' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'file', arguments: '{}' } }] },
      { role: 'user', content: 'continue' },
    ]
    const repaired = repairModelContext(messages)
    assert.deepEqual(repaired.map((message) => message.role), ['system', 'assistant', 'tool', 'user'])
    const result = repaired[2]
    assert.equal(result.role, 'tool')
    if (result.role === 'tool') assert.equal(result.tool_call_id, 'call-1')
    assert.match(result.role === 'tool' ? result.content : '', /lost when the context was compacted/)
  })

  it('ignores inline base64 image payload size in compaction cuts and char counts', () => {
    const make = (payload: string): ModelMessage[] => [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'older request '.repeat(500) },
      { role: 'assistant', content: 'recent reply' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${payload}` } },
        ],
      },
    ]
    const small = make('AAAA')
    const huge = make('A'.repeat(400_000))
    assert.equal(findCompactionCut(huge, 10_000), findCompactionCut(small, 10_000))
    assert.equal(contextChars(huge), contextChars(small))
  })

  it('never cuts inside a tool-call batch or leaves a tool result leading', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'a long historical request'.repeat(30) },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'build', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true}' },
      { role: 'assistant', content: 'done' },
    ]
    const cut = findCompactionCut(messages, 40)
    assert.ok(cut >= 1 && cut <= messages.length - 1)
    assert.notEqual(messages[cut].role, 'tool')
    assert.ok(cut <= 2, 'cut moves back to the assistant that issued the archived batch')
  })
})
