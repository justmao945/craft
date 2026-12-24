import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CompletionStream } from './stream.ts'

describe('completion stream parsing', () => {
  it('accepts null tool-call continuation fields and assembles fragments by index', () => {
    const content: string[] = []
    const usages: unknown[] = []
    const stream = new CompletionStream({
      onContent: (text) => content.push(text),
      onUsage: (usage) => usages.push(usage),
    })
    stream.push(JSON.stringify({ choices: [{ delta: { content: 'Hmm' } }] }))
    stream.push(JSON.stringify({
      choices: [{
        delta: {
          tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'work', arguments: '' } }],
        },
      }],
    }))
    // OpenCode Go repeats the tool call with explicit nulls for fields only sent once.
    stream.push(JSON.stringify({
      choices: [{
        delta: {
          tool_calls: [{ index: 0, id: null, type: 'function', function: { name: null, arguments: '{"action":' } }],
        },
      }],
    }))
    stream.push(JSON.stringify({
      choices: [{
        delta: { tool_calls: [{ index: 0, id: null, function: { name: null, arguments: '"start"}' } }] },
        finish_reason: 'tool_calls',
      }],
    }))
    stream.push(JSON.stringify({
      choices: [],
      usage: { prompt_tokens: 12, completion_tokens: 3, prompt_cache_hit_tokens: 8 },
    }))
    assert.deepEqual(stream.assistant(), {
      role: 'assistant',
      content: 'Hmm',
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'work', arguments: '{"action":"start"}' } }],
    })
    assert.equal(stream.finishReason, 'tool_calls')
    assert.deepEqual(content, ['Hmm'])
    assert.deepEqual(usages, [{ prompt_tokens: 12, completion_tokens: 3, prompt_cache_hit_tokens: 8 }])
  })

  it('orders interleaved calls by index and tolerates null delta/function fields', () => {
    const reasoning: string[] = []
    const stream = new CompletionStream({ onReasoning: (text) => reasoning.push(text) })
    stream.push(JSON.stringify({ choices: [{ delta: { reasoning_content: 'Think' } }] }))
    stream.push(JSON.stringify({
      choices: [{
        delta: {
          tool_calls: [
            { index: 1, id: 'call_1', function: { name: 'web', arguments: '{}' } },
            { index: 0, id: 'call_0', function: { name: 'file', arguments: '{"path":"a.ts"}' } },
            { index: 1, id: null, function: null },
          ],
        },
      }],
    }))
    stream.push(JSON.stringify({ choices: null, usage: null, error: null }))
    const assistant = stream.assistant()
    assert.equal(assistant.content, null)
    assert.equal(assistant.reasoning_content, 'Think')
    assert.deepEqual(assistant.tool_calls, [
      { id: 'call_0', type: 'function', function: { name: 'file', arguments: '{"path":"a.ts"}' } },
      { id: 'call_1', type: 'function', function: { name: 'web', arguments: '{}' } },
    ])
    assert.deepEqual(reasoning, ['Think'])
  })

  it('throws provider errors carried inside the stream', () => {
    const stream = new CompletionStream()
    assert.throws(
      () => stream.push(JSON.stringify({ choices: [], error: { message: 'rate limited' } })),
      /rate limited/,
    )
  })

  it('measures generation from the first actual output fragment to stream completion', () => {
    let now = 0
    const stream = new CompletionStream({}, () => now)
    // Provider prefill and role-only metadata do not start the generation clock.
    now = 400
    stream.push(JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] }))
    now = 900
    stream.push(JSON.stringify({ choices: [{ delta: { reasoning_content: 'Think' } }] }))
    now = 1500
    stream.push(JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] }))
    now = 2500
    stream.complete()
    assert.equal(stream.generationMs, 1600)
  })

  it('starts timing on tool-call fragments and omits unmeasurable durations', () => {
    let now = 0
    const stream = new CompletionStream({}, () => now)
    now = 200
    stream.push(JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'web', arguments: '' } }] } }],
    }))
    now = 1200
    stream.complete()
    assert.equal(stream.generationMs, 1000)

    const empty = new CompletionStream({}, () => now)
    empty.complete()
    assert.equal(empty.generationMs, undefined)

    const instant = new CompletionStream({}, () => now)
    instant.push(JSON.stringify({ choices: [{ delta: { content: 'x' } }] }))
    instant.complete()
    assert.equal(instant.generationMs, undefined)
  })

  it('reports first output and estimated deltas for live rate without counting role metadata', () => {
    let now = 0
    const firstOutputs: string[] = []
    const estimates: number[] = []
    const stream = new CompletionStream({
      onFirstOutput: () => firstOutputs.push(now === 100 ? 'at-100' : String(now)),
      onOutput: (tokens) => estimates.push(tokens),
    }, () => now)
    // Role-only metadata is not generation output.
    stream.push(JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] }))
    assert.deepEqual(firstOutputs, [])
    now = 100
    stream.push(JSON.stringify({ choices: [{ delta: { reasoning_content: 'think' } }] }))
    stream.push(JSON.stringify({ choices: [{ delta: { content: '你好' } }] }))
    stream.push(JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'work', arguments: '{"a":1}' } }] } }],
    }))
    // Repeated ids are not counted twice as fresh output text.
    stream.push(JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: null, arguments: '}' } }] } }],
    }))
    assert.deepEqual(firstOutputs, ['at-100'])
    assert.equal(estimates.length, 4)
    assert.ok(estimates.every((tokens) => tokens > 0))
    assert.equal(stream.generationMs, undefined)
    now = 500
    stream.complete()
    assert.equal(stream.generationMs, 400)
    assert.equal(firstOutputs.length, 1)
  })
})
