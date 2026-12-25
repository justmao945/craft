import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { DevelopmentSnapshot } from '@craft/sdk'
import { reconcileSnapshot } from '../../apps/development/snapshot.ts'

function snapshot(liveOutputRate: number, generatedAt: number): DevelopmentSnapshot {
  return {
    generatedAt,
    projects: [
      {
        id: 'app-a',
        name: 'App A',
        state: 'running',
        queued: 0,
        startedAt: 100,
        latestAction: 'Working',
        mainAgent: {
          id: 'main',
          role: 'main',
          status: 'running',
          startedAt: 100,
          usage: { input: 100, output: 20, cache: 0, cacheRate: 0, requests: 1, liveOutputRate },
        },
        subagents: [
          { id: 'sub-1', role: 'subagent', status: 'completed', startedAt: 110, finishedAt: 120 },
        ],
        todos: [
          { id: 'todo-1', content: 'First', status: 'in_progress' },
          { id: 'todo-2', content: 'Second', status: 'pending' },
        ],
        taskUsage: {
          startedAt: 100, input: 500, output: 80, cache: 0, cacheRate: 0,
          requests: 2, cost: 0.1, currency: 'CNY',
        },
        taskHistory: [
          { id: 'h-1', startedAt: 10, finishedAt: 20, input: 50, output: 10, cache: 0, cacheRate: 0, requests: 1 },
        ],
      },
      {
        id: 'app-b',
        name: 'App B',
        state: 'idle',
        queued: 0,
        startedAt: 10,
        latestAction: '',
        todos: [],
      },
    ],
  }
}

describe('Development snapshot reconciliation', () => {
  it('keeps the previous snapshot identity when only generatedAt changes', () => {
    const first = snapshot(40, 1)
    const next = snapshot(40, 2)
    assert.equal(reconcileSnapshot(first, next), first)
  })

  it('reuses unchanged projects, agents, todos and history while replacing the live field', () => {
    const first = snapshot(40, 1)
    const next = snapshot(55, 2)
    const merged = reconcileSnapshot(first, next)
    assert.notEqual(merged, first)
    assert.notEqual(merged.projects, first.projects)
    assert.equal(merged.projects[1], first.projects[1])
    assert.equal(merged.projects[0].todos, first.projects[0].todos)
    assert.equal(merged.projects[0].taskHistory, first.projects[0].taskHistory)
    assert.equal(merged.projects[0].subagents, first.projects[0].subagents)
    assert.equal(merged.projects[0].subagents?.[0], first.projects[0].subagents?.[0])
    assert.notEqual(merged.projects[0].mainAgent, first.projects[0].mainAgent)
    assert.notEqual(merged.projects[0].mainAgent?.usage, first.projects[0].mainAgent?.usage)
    assert.equal(merged.projects[0].mainAgent?.usage?.liveOutputRate, 55)
  })
})
