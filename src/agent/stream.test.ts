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

  it('measures generation from the first to the last output fragment, excluding trailer and EOF wait', () => {
    let now = 0
    const stream = new CompletionStream({}, () => now)
    // Provider prefill and role-only metadata do not start the generation clock.
    now = 400
    stream.push(JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] }))
    now = 900
    stream.push(JSON.stringify({ choices: [{ delta: { reasoning_content: 'Think' } }] }))
    now = 1500
    stream.push(JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] }))
    // Finish-only and usage-only chunks are post-generation bookkeeping.
    now = 1900
    stream.push(JSON.stringify({ choices: [{ delta: null, finish_reason: 'stop' }] }))
    now = 2500
    stream.push(JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }))
    // A long delay before [DONE]/EOF must not stretch the measured generation time.
    now = 25_000
    stream.complete()
    assert.equal(stream.finishReason, 'stop')
    assert.equal(stream.generationMs, 600)
  })

  it('times reasoning-only and tool-call-only streams from their output fragments', () => {
    let now = 0
    const reasoning = new CompletionStream({}, () => now)
    now = 100
    reasoning.push(JSON.stringify({ choices: [{ delta: { reasoning_content: 'Think' } }] }))
    now = 300
    reasoning.push(JSON.stringify({ choices: [{ delta: { reasoning_content: ' more' } }] }))
    now = 400
    reasoning.push(JSON.stringify({ choices: [{ delta: null, finish_reason: 'stop' }] }))
    now = 500
    reasoning.push(JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }))
    now = 15_000
    reasoning.complete()
    assert.equal(reasoning.generationMs, 200)
    assert.deepEqual(reasoning.assistant(), { role: 'assistant', content: null, reasoning_content: 'Think more' })

    const toolCalls = new CompletionStream({}, () => now)
    now = 16_000
    toolCalls.push(JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'web', arguments: '' } }] } }],
    }))
    now = 16_500
    toolCalls.push(JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: null, function: { name: null, arguments: '{"q":"x"}' } }] } }],
    }))
    now = 16_600
    toolCalls.push(JSON.stringify({ choices: [{ delta: null, finish_reason: 'tool_calls' }] }))
    now = 20_000
    toolCalls.complete()
    assert.equal(toolCalls.generationMs, 500)
    assert.deepEqual(toolCalls.assistant(), {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'web', arguments: '{"q":"x"}' } }],
    })
  })

  it('omits generation time for a single output chunk and streams without output', () => {
    let now = 0
    const single = new CompletionStream({}, () => now)
    now = 100
    single.push(JSON.stringify({ choices: [{ delta: { content: 'x' } }] }))
    now = 5000
    single.push(JSON.stringify({ choices: [{ delta: null, finish_reason: 'stop' }] }))
    now = 5100
    single.push(JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 1 } }))
    single.complete()
    // One chunk has no measurable interval; the old trailer wait must not fabricate one.
    assert.equal(single.generationMs, undefined)

    const empty = new CompletionStream({}, () => now)
    empty.complete()
    assert.equal(empty.generationMs, undefined)

    const metadataOnly = new CompletionStream({}, () => now)
    metadataOnly.push(JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] }))
    metadataOnly.push(JSON.stringify({ choices: [{ delta: null, finish_reason: 'stop' }] }))
    metadataOnly.push(JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 0 } }))
    now = 20_000
    metadataOnly.complete()
    assert.equal(metadataOnly.generationMs, undefined)
  })

  it('does not measure an incomplete attempt and times a fresh retry independently', () => {
    let now = 0
    const failed = new CompletionStream({}, () => now)
    now = 100
    failed.push(JSON.stringify({ choices: [{ delta: { content: 'partial' } }] }))
    now = 5000
    assert.equal(failed.generationMs, undefined)

    const retry = new CompletionStream({}, () => now)
    retry.push(JSON.stringify({ choices: [{ delta: { content: 'a' } }] }))
    now = 5600
    retry.push(JSON.stringify({ choices: [{ delta: { content: 'b' } }] }))
    now = 20_000
    retry.complete()
    assert.equal(retry.generationMs, 600)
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
    stream.push(JSON.stringify({ choices: [{ delta: { content: '!' } }] }))
    stream.complete()
    assert.equal(stream.generationMs, 400)
    assert.equal(firstOutputs.length, 1)
  })
})
