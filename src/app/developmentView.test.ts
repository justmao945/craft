import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { DevelopmentAgent } from '@craft/sdk'
import { backRoute, LIST_ROUTE, routeProject, subagentCounts } from '../../apps/development/view.ts'

const agent = (id: string, status: DevelopmentAgent['status']): DevelopmentAgent => ({ id, role: 'subagent', status })

describe('development App route helpers', () => {
  it('walks system Back from subagents to detail to the project list and then exits', () => {
    const subagents = { view: 'subagents' as const, projectId: 'app-a' }
    const detail = backRoute(subagents)
    assert.deepEqual(detail, { view: 'detail', projectId: 'app-a' })
    const list = detail ? backRoute(detail) : undefined
    assert.equal(list, LIST_ROUTE)
    assert.equal(backRoute(LIST_ROUTE), undefined)
  })

  it('resolves a route target only while the project exists and counts subagent states', () => {
    const projects = [{ id: 'app-a', name: 'A' }, { id: 'app-b', name: 'B' }]
    assert.equal(routeProject(LIST_ROUTE, projects), undefined)
    assert.deepEqual(routeProject({ view: 'detail', projectId: 'app-b' }, projects), projects[1])
    assert.equal(routeProject({ view: 'subagents', projectId: 'gone' }, projects), undefined)
    assert.deepEqual(subagentCounts([
      agent('1', 'queued'),
      agent('2', 'running'),
      agent('3', 'running'),
      agent('4', 'completed'),
      agent('5', 'failed'),
      agent('6', 'failed'),
    ]), { total: 6, running: 2, queued: 1, completed: 1, failed: 2 })
    assert.deepEqual(subagentCounts(undefined), { total: 0, running: 0, queued: 0, completed: 0, failed: 0 })
  })
})
