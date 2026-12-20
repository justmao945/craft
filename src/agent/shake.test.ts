import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { SHAKEN_PREFIX, estimateTextTokens, scaleUsageAfterShake, shakeLeavesHeadroom, shakeToolResults, SHAKE_HEADROOM } from './shake.ts'
import type { ModelMessage } from './context.ts'

function call(id: string, name: string): ModelMessage {
  return { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] }
}

describe('tool result shake', () => {
  it('elides old large tool results but protects the recent tail and in-flight batch', () => {
    const oldOutput = 'old web result '.repeat(20_000)
    const currentOutput = 'current web result '.repeat(10_000)
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'first task' },
      call('call-old', 'web'),
      { role: 'tool', tool_call_id: 'call-old', content: oldOutput },
      { role: 'assistant', content: 'finished first task' },
      { role: 'user', content: 'next task' },
      call('call-current', 'web'),
      { role: 'tool', tool_call_id: 'call-current', content: currentOutput },
    ]
    const result = shakeToolResults(messages)
    assert.equal(result.changed, true)
    assert.equal(result.elided, 1)
    assert.ok(result.tokensSaved > 4_000)
    assert.equal(result.tokensAfter, result.tokensBefore - result.tokensSaved)
    assert.ok(messages[3].role === 'tool' && messages[3].content.startsWith(SHAKEN_PREFIX))
    assert.ok(messages[3].role === 'tool' && messages[3].content.includes('web output elided'))
    assert.equal(messages[3].role === 'tool' && messages[3].tool_call_id, 'call-old')
    assert.equal(messages[7].role === 'tool' && messages[7].content, currentOutput)
    assert.equal(messages.length, 8)
    assert.deepEqual(messages.map((message) => message.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'user', 'assistant', 'tool'])
  })

  it('keeps recent results inside the protected token tail', () => {
    const output = 'recent result '.repeat(800)
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'task' },
      call('call-recent', 'file'),
      { role: 'tool', tool_call_id: 'call-recent', content: output },
      { role: 'assistant', content: 'done' },
      { role: 'user', content: 'follow-up' },
    ]
    const result = shakeToolResults(messages, { minSavings: 0 })
    assert.equal(result.changed, false)
    assert.equal(messages[3].role === 'tool' && messages[3].content, output)
  })

  it('requires the total savings gate and skips already shaken or tiny results', () => {
    const small = 'small result'
    const messages: ModelMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'task' },
      call('call-small', 'file'),
      { role: 'tool', tool_call_id: 'call-small', content: small },
      call('call-large', 'web'),
      { role: 'tool', tool_call_id: 'call-large', content: 'x'.repeat(400) },
      { role: 'assistant', content: 'done' },
      { role: 'user', content: 'again' },
    ]
    const blocked = shakeToolResults(messages, { protectTokens: 0, minSavings: 10_000, minResultTokens: 10 })
    assert.equal(blocked.changed, false)
    assert.equal(messages[5].role === 'tool' && messages[5].content, 'x'.repeat(400))

    const first = shakeToolResults(messages, { protectTokens: 0, minSavings: 0, minResultTokens: 10 })
    assert.equal(first.changed, true)
    assert.equal(first.elided, 1)
    const second = shakeToolResults(messages, { protectTokens: 0, minSavings: 0, minResultTokens: 10 })
    assert.equal(second.changed, false)
    assert.equal(second.elided, 0)
  })

  it('uses a compact token estimate for ASCII and non-ASCII text', () => {
    assert.ok(estimateTextTokens('abcd') < estimateTextTokens('中文'))
    assert.ok(estimateTextTokens('x'.repeat(400)) >= 90)
  })

  it('scales provider usage and requires real headroom after a shake', () => {
    assert.equal(scaleUsageAfterShake(500_000, 1000, 400), 200_000)
    assert.equal(scaleUsageAfterShake(0, 0, 100), 0)
    assert.equal(shakeLeavesHeadroom(400_000, 500_000), true)
    assert.equal(shakeLeavesHeadroom(420_000, 500_000), false)
    assert.equal(SHAKE_HEADROOM, 0.8)
  })
})
