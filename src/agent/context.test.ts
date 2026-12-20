import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { decodeContextJsonl, encodeContextJsonl, findCompactionCut, repairModelContext } from './context.ts'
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
