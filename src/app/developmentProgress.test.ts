import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { developmentFingerprint, summarizeDevelopment } from './developmentProgress.ts'
import type { DevelopmentInput } from './developmentProgress.ts'
import type { TodoItem } from '../shared/types.ts'

function input(overrides: Partial<DevelopmentInput> = {}): DevelopmentInput {
  return {
    id: 'app-a',
    name: 'App A',
    icon: 'A',
    tone: 'mint',
    todos: [],
    busy: false,
    queued: 0,
    waiting: false,
    hasRelease: false,
    hasDraft: false,
    ...overrides,
  }
}

describe('development progress', () => {
  it('aggregates completed tasks across Apps and exposes the current step per App', () => {
    const plan: TodoItem[] = [
      { id: '1', content: 'Design', status: 'completed' },
      { id: '2', content: 'Build', status: 'in_progress' },
      { id: '3', content: 'Test', status: 'pending' },
    ]
    const progress = summarizeDevelopment([
      input({ todos: plan, busy: true }),
      input({ id: 'app-b', name: 'App B', todos: [
        { id: 'a', content: 'One', status: 'completed' },
        { id: 'b', content: 'Two', status: 'pending' },
      ] }),
    ])
    assert.equal(progress.completed, 2)
    assert.equal(progress.total, 5)
    assert.equal(progress.percent, 40)
    assert.equal(progress.active, true)
    assert.deepEqual(progress.entries.map((entry) => entry.state), ['working', 'paused'])
    assert.equal(progress.entries[0].current, 'Build')
    assert.equal(progress.entries[1].current, 'Two')
  })

  it('treats pending confirmation and queues separately from active work', () => {
    const waiting = summarizeDevelopment([input({ busy: true, waiting: true, todos: [{ id: '1', content: 'Publish', status: 'pending' }] })])
    assert.equal(waiting.entries[0].state, 'waiting')
    assert.equal(waiting.active, false)

    const queued = summarizeDevelopment([input({ queued: 2, busy: false, todos: [{ id: '1', content: 'Next', status: 'completed' }] })])
    assert.equal(queued.entries[0].state, 'queued')
    assert.equal(queued.entries[0].queued, 2)
    assert.equal(queued.active, true)
  })

  it('keeps runnable Apps with version switches and tracks a starting App with no plan yet', () => {
    const progress = summarizeDevelopment([
      input({ id: 'idle' }),
      input({ id: 'new', busy: true }),
      input({ id: 'release-only', hasRelease: true }),
      input({ id: 'both', hasRelease: true, hasDraft: true }),
    ])
    assert.deepEqual(progress.entries.map((entry) => entry.id), ['new', 'release-only', 'both'])
    assert.equal(progress.total, 0)
    assert.equal(progress.entries[0].state, 'working')
    assert.equal(progress.entries[1].state, 'idle')
    assert.equal(progress.entries[2].hasRelease, true)
    assert.equal(progress.entries[2].hasDraft, true)
    assert.equal(progress.active, true)
  })

  it('changes its subscription fingerprint with progress, state or current step', () => {
    const plan: TodoItem[] = [{ id: '1', content: 'Build', status: 'in_progress' }]
    const first = developmentFingerprint(summarizeDevelopment([input({ todos: plan, busy: true })]))
    const same = developmentFingerprint(summarizeDevelopment([input({ todos: plan, busy: true })]))
    const moved = developmentFingerprint(summarizeDevelopment([input({ todos: [{ ...plan[0], status: 'completed' }], busy: false })]))
    assert.equal(first, same)
    assert.notEqual(first, moved)
  })
})
