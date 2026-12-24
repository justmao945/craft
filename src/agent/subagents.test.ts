import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { appBuildLockKey, fileLockKey, withKeyLock } from './sharedLocks.ts'
import { SubagentTracker } from './subagents.ts'
import { runToolBatch } from './toolBatch.ts'
import type { BatchToolCall } from './toolBatch.ts'
import { assertDelegateAllowed, assertToolAllowed, assertWorkAllowed, canDelegate, canUseWork } from './toolPolicy.ts'
import type { AgentRole } from './toolPolicy.ts'
import { generalSubagentTools, generalTools, projectTools, subagentTools, unboundTools } from './tools.ts'
import type { ToolList } from './providers/types'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

const names = (tools: ToolList): string[] => tools.map((tool) => tool.function.name)
const allTools: ToolList = [...generalTools, ...projectTools, ...subagentTools]
const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
}
const deferred = <T = void>(): Deferred<T> => Promise.withResolvers<T>()
const errorOf = (output: unknown): string => {
  if (output && typeof output === 'object' && 'error' in output && typeof output.error === 'string') return output.error
  return ''
}
const isFailed = (output: unknown): boolean =>
  !!output && typeof output === 'object' && 'ok' in output && output.ok === false

function delegateCalls(gates: Deferred<unknown>[], started: number[], active: { value: number; max: number }): BatchToolCall[] {
  return gates.map((gate, index) => ({
    id: `call-${index}`,
    name: 'delegate',
    run: async () => {
      started.push(index)
      active.value += 1
      active.max = Math.max(active.max, active.value)
      try {
        return await gate.promise
      } finally {
        active.value -= 1
      }
    },
  }))
}

describe('subagent tool batches', () => {
  it('runs up to the default three delegates at once, queues the fourth and keeps call order', async () => {
    const gates = Array.from({ length: 4 }, () => deferred<unknown>())
    const started: number[] = []
    const active = { value: 0, max: 0 }
    const run = runToolBatch(delegateCalls(gates, started, active), { role: 'general', roundTools: generalTools })
    await flush()
    assert.deepEqual(started, [0, 1, 2])
    assert.equal(active.max, 3)
    gates[1].resolve('one')
    await flush()
    assert.deepEqual(started, [0, 1, 2, 3])
    gates[3].resolve('three')
    gates[0].resolve('zero')
    gates[2].resolve('two')
    const results = await run
    assert.deepEqual(results.map((result) => result.id), ['call-0', 'call-1', 'call-2', 'call-3'])
    assert.deepEqual(results.map((result) => result.output), ['zero', 'one', 'two', 'three'])
    assert.equal(active.value, 0)
  })

  it('clamps configured concurrency to the maximum six and drains queued delegates', async () => {
    const gates = Array.from({ length: 8 }, () => deferred<unknown>())
    const started: number[] = []
    const active = { value: 0, max: 0 }
    const run = runToolBatch(delegateCalls(gates, started, active), { role: 'app', roundTools: projectTools, concurrency: 99 })
    await flush()
    assert.equal(started.length, 6)
    assert.equal(active.max, 6)
    for (const gate of gates) gate.resolve('ok')
    const results = await run
    assert.equal(results.length, 8)
    assert.equal(active.max, 6)
    assert.ok(results.every((result) => result.output === 'ok'))
  })

  it('waits for a delegate batch before non-delegate tools and runs them one at a time', async () => {
    const delegateGate = deferred<void>()
    const fileGate = deferred<void>()
    const lastGate = deferred<void>()
    const events: string[] = []
    const calls: BatchToolCall[] = [
      {
        id: 'd0',
        name: 'delegate',
        run: async () => { events.push('d0:start'); await delegateGate.promise; events.push('d0:end'); return 'd0' },
      },
      {
        id: 'd1',
        name: 'delegate',
        run: async () => { events.push('d1:start'); await delegateGate.promise; events.push('d1:end'); return 'd1' },
      },
      {
        id: 'f2',
        name: 'file',
        run: async () => { events.push('f2:start'); await fileGate.promise; events.push('f2:end'); return 'f2' },
      },
      {
        id: 'p3',
        name: 'preview',
        run: async () => { events.push('p3:start'); return 'p3' },
      },
      {
        id: 'd4',
        name: 'delegate',
        run: async () => { events.push('d4:start'); await lastGate.promise; events.push('d4:end'); return 'd4' },
      },
    ]
    const run = runToolBatch(calls, { role: 'app', roundTools: projectTools, concurrency: 3 })
    await flush()
    assert.deepEqual(events, ['d0:start', 'd1:start'])
    delegateGate.resolve()
    await flush()
    assert.ok(events.indexOf('f2:start') > events.indexOf('d0:end'))
    assert.ok(events.indexOf('f2:start') > events.indexOf('d1:end'))
    assert.ok(!events.includes('p3:start'))
    assert.ok(!events.includes('d4:start'))
    fileGate.resolve()
    await flush()
    assert.ok(events.indexOf('p3:start') > events.indexOf('f2:end'))
    assert.ok(events.indexOf('d4:start') > events.indexOf('p3:start'))
    lastGate.resolve()
    const results = await run
    assert.deepEqual(results.map((result) => result.output), ['d0', 'd1', 'f2', 'p3', 'd4'])
  })

  it('keeps sibling subagents running when one fails and orders the error result', async () => {
    const firstGate = deferred<void>()
    const secondGate = deferred<void>()
    const started: number[] = []
    const calls: BatchToolCall[] = [
      {
        id: 'd0',
        name: 'delegate',
        run: async () => { started.push(0); await firstGate.promise; throw new Error('child failed') },
      },
      {
        id: 'd1',
        name: 'delegate',
        run: async () => { started.push(1); await secondGate.promise; return 'ok-1' },
      },
      {
        id: 'd2',
        name: 'delegate',
        run: async () => { started.push(2); return 'ok-2' },
      },
      { id: 'f3', name: 'file', run: async () => 'file-ok' },
    ]
    const run = runToolBatch(calls, { role: 'general', roundTools: generalTools, concurrency: 2 })
    await flush()
    assert.deepEqual(started, [0, 1])
    secondGate.resolve()
    await flush()
    assert.deepEqual(started, [0, 1, 2])
    firstGate.resolve()
    const results = await run
    assert.deepEqual(results.map((result) => result.id), ['d0', 'd1', 'd2', 'f3'])
    assert.match(errorOf(results[0].output), /child failed/)
    assert.equal(results[1].output, 'ok-1')
    assert.equal(results[2].output, 'ok-2')
    assert.equal(results[3].output, 'file-ok')
  })

  it('aborts queued and later finds without starting them when the parent stops', async () => {
    let ran = false
    const skipped = await runToolBatch([
      { id: 'a', name: 'file', run: async () => { ran = true; return 'late' } },
    ], { role: 'general', roundTools: generalTools, aborted: () => true, stopMessage: 'parent stopped' })
    assert.equal(ran, false)
    assert.deepEqual(skipped[0].output, { ok: false, error: 'parent stopped' })

    let aborted = false
    const gates = Array.from({ length: 4 }, () => deferred<unknown>())
    const started: number[] = []
    const active = { value: 0, max: 0 }
    let fileRan = false
    const calls = [
      ...delegateCalls(gates, started, active),
      { id: 'late-file', name: 'file', run: async () => { fileRan = true; return 'late' } },
    ]
    const run = runToolBatch(calls, {
      role: 'general',
      roundTools: generalTools,
      concurrency: 2,
      aborted: () => aborted,
      stopMessage: 'parent stopped',
    })
    await flush()
    assert.deepEqual(started, [0, 1])
    aborted = true
    gates[0].reject(new Error('child stopped'))
    gates[1].reject(new Error('child stopped'))
    const results = await run
    assert.deepEqual(started, [0, 1])
    assert.equal(fileRan, false)
    assert.match(errorOf(results[0].output), /child stopped/)
    assert.match(errorOf(results[1].output), /child stopped/)
    assert.deepEqual(results[2].output, { ok: false, error: 'parent stopped' })
    assert.deepEqual(results[3].output, { ok: false, error: 'parent stopped' })
    assert.deepEqual(results[4].output, { ok: false, error: 'parent stopped' })
  })
})

describe('agent roles and hard tool guards', () => {
  it('exposes delegate to general chat with only generic tools for its subagents', () => {
    assert.ok(names(generalTools).includes('delegate'))
    assert.ok(names(generalTools).includes('work'))
    assert.ok(names(projectTools).includes('delegate'))
    assert.deepEqual(names(generalSubagentTools), ['file', 'web'])
    assert.deepEqual(names(subagentTools), ['file', 'build', 'preview', 'web'])
    assert.equal(canDelegate('general'), true)
    assert.equal(canUseWork('general'), true)
    assert.equal(canDelegate('app'), true)
    assert.equal(canUseWork('app'), false)
    assert.equal(canDelegate('general-subagent'), false)
    assert.equal(canDelegate('app-subagent'), false)
    assert.equal(canUseWork('general-subagent'), false)
  })

  it('hard-rejects hallucinated delegate, work and other undeclared tools even if offered', async () => {
    const cases: { role: AgentRole; allowed: string[]; denied: string[] }[] = [
      {
        role: 'general-subagent',
        allowed: ['file', 'web'],
        denied: ['delegate', 'work', 'app', 'todo', 'memory', 'schedule', 'device', 'build', 'preview', 'publish'],
      },
      {
        role: 'app-subagent',
        allowed: ['file', 'build', 'preview', 'web'],
        denied: ['delegate', 'work', 'todo', 'publish', 'app', 'memory', 'schedule', 'device'],
      },
      {
        role: 'app',
        allowed: ['file', 'build', 'preview', 'todo', 'delegate', 'publish', 'web', 'app'],
        denied: ['work', 'memory', 'schedule', 'device'],
      },
    ]
    for (const entry of cases) {
      for (const name of entry.allowed) assert.doesNotThrow(() => assertToolAllowed(entry.role, allTools, name), `${entry.role} ${name}`)
      for (const name of entry.denied) assert.throws(() => assertToolAllowed(entry.role, allTools, name), /not allowed/, `${entry.role} ${name}`)
      let ran = false
      const calls = entry.denied.map((name, index): BatchToolCall => ({
        id: `${entry.role}-${index}`,
        name,
        run: async () => { ran = true; return 'should not run' },
      }))
      const results = await runToolBatch(calls, { role: entry.role, roundTools: allTools })
      assert.equal(ran, false)
      assert.equal(results.length, entry.denied.length)
      assert.ok(results.every((result) => isFailed(result.output)))
    }
    assert.throws(() => assertDelegateAllowed('app-subagent'), /cannot delegate/)
    assert.throws(() => assertDelegateAllowed('general-subagent'), /cannot delegate/)
    assert.throws(() => assertWorkAllowed('app-subagent'), /only available to the assistant/)
    assert.throws(() => assertWorkAllowed('general-subagent'), /only available to the assistant/)
    assert.throws(() => assertWorkAllowed('app'), /only available to the assistant/)
  })

  it('checks the current round tools so an unbind or general session cannot call undeclared tools', async () => {
    assert.throws(() => assertToolAllowed('general', unboundTools, 'delegate'), /not available in this round/)
    assert.throws(() => assertToolAllowed('app', unboundTools, 'delegate'), /not available in this round/)
    assert.throws(() => assertToolAllowed('app', projectTools, 'app'), /not available in this round/)
    assert.throws(() => assertToolAllowed('general', generalTools, 'publish'), /not allowed/)
    assert.doesNotThrow(() => assertToolAllowed('app', unboundTools, 'app'))
    assert.doesNotThrow(() => assertToolAllowed('app', projectTools, 'delegate'))
    assert.doesNotThrow(() => assertToolAllowed('general', generalTools, 'delegate'))
    let ran = false
    const [result] = await runToolBatch([
      { id: 'bad', name: 'delegate', run: async () => { ran = true; return 'nope' } },
    ], { role: 'app', roundTools: unboundTools })
    assert.equal(ran, false)
    assert.match(errorOf(result.output), /not available in this round/)
  })

  it('keeps the shared todo plan owned by parent sessions, never subagents', async () => {
    assert.ok(names(generalTools).includes('todo'))
    assert.ok(names(projectTools).includes('todo'))
    assert.ok(!names(generalSubagentTools).includes('todo'))
    assert.ok(!names(subagentTools).includes('todo'))
    for (const role of ['general-subagent', 'app-subagent'] as const) {
      assert.throws(() => assertToolAllowed(role, allTools, 'todo'), /not allowed/)
      let ran = false
      const [result] = await runToolBatch([
        { id: 'plan', name: 'todo', run: async () => { ran = true; return { ok: true } } },
      ], { role, roundTools: allTools })
      assert.equal(ran, false)
      assert.match(errorOf(result.output), /not allowed/)
    }
  })
})

describe('shared resource isolation', () => {
  it('serializes same-App build/preview work, allows other Apps, and releases failed locks', async () => {
    const events: string[] = []
    const gate = deferred<void>()
    const first = withKeyLock(appBuildLockKey('app-a'), async () => {
      events.push('a1:start')
      await gate.promise
      events.push('a1:end')
    })
    const second = withKeyLock(appBuildLockKey('app-a'), async () => {
      events.push('a2:start')
    })
    const other = withKeyLock(appBuildLockKey('app-b'), async () => {
      events.push('b:start')
    })
    await flush()
    assert.deepEqual(events, ['a1:start', 'b:start'])
    gate.resolve()
    await Promise.all([first, second, other])
    assert.deepEqual(events, ['a1:start', 'b:start', 'a1:end', 'a2:start'])

    await assert.rejects(withKeyLock(appBuildLockKey('app-c'), async () => { throw new Error('boom') }), /boom/)
    let ran = false
    await withKeyLock(appBuildLockKey('app-c'), async () => { ran = true })
    assert.equal(ran, true)
  })

  it('serializes edits of one file while different files and workspaces stay parallel', async () => {
    const events: string[] = []
    const gate = deferred<void>()
    const first = withKeyLock(fileLockKey('app-a', 'shared.ts'), async () => {
      events.push('shared1:start')
      await gate.promise
      events.push('shared1:end')
    })
    const sameFile = withKeyLock(fileLockKey('app-a', 'shared.ts'), async () => {
      events.push('shared2:start')
    })
    const otherFile = withKeyLock(fileLockKey('app-a', 'other.ts'), async () => {
      events.push('other:start')
    })
    await flush()
    assert.deepEqual(events, ['shared1:start', 'other:start'])
    gate.resolve()
    await Promise.all([first, sameFile, otherFile])
    assert.deepEqual(events, ['shared1:start', 'other:start', 'shared1:end', 'shared2:start'])
  })

  it('holds the delegate barrier before parent build while sibling build probes serialize', async () => {
    const events: string[] = []
    let activeProbes = 0
    let maxProbes = 0
    const probe = (label: string): Promise<string> => withKeyLock(appBuildLockKey('shared-app'), async () => {
      activeProbes += 1
      maxProbes = Math.max(maxProbes, activeProbes)
      events.push(`${label}:start`)
      await flush()
      events.push(`${label}:end`)
      activeProbes -= 1
      return label
    })
    const calls: BatchToolCall[] = [
      { id: 'child-build', name: 'delegate', run: () => probe('child-build') },
      { id: 'child-preview', name: 'delegate', run: () => probe('child-preview') },
      { id: 'parent-build', name: 'build', run: async () => { events.push('parent-build:queued'); return probe('parent-build') } },
    ]
    const results = await runToolBatch(calls, { role: 'app', roundTools: projectTools, concurrency: 2 })
    assert.deepEqual(results.map((result) => result.output), ['child-build', 'child-preview', 'parent-build'])
    assert.equal(maxProbes, 1)
    const firstDelegateEnd = Math.min(events.indexOf('child-build:end'), events.indexOf('child-preview:end'))
    assert.ok(events.indexOf('parent-build:queued') > firstDelegateEnd)
    assert.ok(events.lastIndexOf('parent-build:end') > events.indexOf('parent-build:queued'))
  })
})

describe('subagent tracking', () => {
  it('keeps sibling state active when one child finishes and only aborts live children', async () => {
    const tracker = new SubagentTracker<{ aborted: boolean; abort(): void }>()
    const first = { aborted: false, abort() { this.aborted = true } }
    const second = { aborted: false, abort() { this.aborted = true } }
    const firstGate = deferred<string>()
    const secondGate = deferred<string>()
    const firstTask = tracker.track(first, firstGate.promise)
    const secondTask = tracker.track(second, secondGate.promise)
    assert.equal(tracker.size, 2)
    firstGate.resolve('first')
    await firstTask
    await flush()
    assert.equal(tracker.size, 1)
    assert.equal(first.aborted, false)
    assert.equal(second.aborted, false)
    tracker.abortAll()
    assert.equal(first.aborted, false)
    assert.equal(second.aborted, true)
    secondGate.resolve('second')
    await secondTask
    await tracker.drain()
    assert.equal(tracker.size, 0)
  })

  it('drains rejected children without leaving the tracker stuck', async () => {
    const tracker = new SubagentTracker<{ aborted: boolean; abort(): void }>()
    const child = { aborted: false, abort() { this.aborted = true } }
    const gate = deferred<void>()
    const task = tracker.track(child, gate.promise)
    assert.equal(tracker.size, 1)
    gate.reject(new Error('child stopped'))
    await assert.rejects(task, /child stopped/)
    await tracker.drain()
    assert.equal(tracker.size, 0)
  })
})
