import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  capText,
  clampWebCount,
  compactScheduleList,
  compactScheduleTask,
  compactWorkStatus,
  shapeWebPage,
  shapeWebSearchResults,
} from './toolOutput.ts'
import type { ScheduleRun, ScheduleTask } from '../shared/schedules.ts'
import type { TodoItem } from '../shared/types.ts'

function scheduleTask(overrides: Partial<ScheduleTask> = {}): ScheduleTask {
  return {
    id: 'task-1',
    title: 'Title',
    brief: 'Brief',
    kind: 'agent',
    runAt: 1_800_000_000_000,
    nextRunAt: 1_800_000_000_000,
    intervalMinutes: 0,
    intervalValue: 0,
    intervalUnit: '',
    enabled: true,
    status: 'scheduled',
    createdAt: 1,
    lastRunAt: 0,
    lastResult: '',
    lastError: '',
    ...overrides,
  }
}

function todo(id: string, content: string, status: TodoItem['status']): TodoItem {
  return { id, content, status }
}

const health = { exactAlarms: true, notifications: true, vendor: '', background: 'verified' } as const

describe('tool output compaction', () => {
  it('truncates oversized text and leaves short text untouched', () => {
    assert.equal(capText('short', 10), 'short')
    const cut = capText('0123456789abcdef', 5)
    assert.ok(cut.startsWith('01234'))
    assert.ok(cut.includes('truncated 11 chars'))
    assert.ok(cut.length < 40)
  })

  it('bounds web searches and page reads', () => {
    assert.equal(clampWebCount(undefined), 5)
    assert.equal(clampWebCount(10), 6)
    assert.equal(clampWebCount(1), 1)
    const raw = Array.from({ length: 9 }, (_, index) => ({
      title: `Title ${index} ${'x'.repeat(300)}`,
      url: `https://example.com/${index}`,
      snippet: 's'.repeat(500),
      summary: 'm'.repeat(1200),
      content: 'c'.repeat(3000),
      site_name: 'Example',
      date: '2026-12-20',
    }))
    const concise = shapeWebSearchResults(raw, false)
    assert.equal(concise.results.length, 6)
    assert.equal('content' in concise.results[0], false)
    assert.ok(concise.results[0].summary.length < 500)
    assert.ok(concise.results[0].snippet.length < 300)
    assert.ok(JSON.stringify(concise).length < 7000)
    const withContent = shapeWebSearchResults(raw, true)
    assert.ok(withContent.results[0].content.length < 1000)
    assert.ok(JSON.stringify(withContent).length < 12000)
    const page = shapeWebPage('T'.repeat(500), 'p'.repeat(20000))
    assert.ok(page.title.length < 250)
    assert.ok(page.content.length < 6200)
    assert.ok(page.content.includes('truncated 14000 chars'))
  })

  it('compacts schedule list and create output without losing status', () => {
    const task = scheduleTask({
      title: 'Daily check ' + 't'.repeat(120),
      brief: 'b'.repeat(300),
      lastResult: 'r'.repeat(500),
      intervalMinutes: 1440,
      intervalValue: 1,
      intervalUnit: 'days',
    })
    const compact = compactScheduleTask(task)
    assert.equal(compact.id, task.id)
    assert.equal(compact.nextRunAt, task.nextRunAt)
    assert.equal(compact.recurrence, 'every 1d')
    assert.ok(compact.brief && compact.brief.length < 220)
    assert.ok(compact.lastResult && compact.lastResult.length < 320)
    const runs: ScheduleRun[] = Array.from({ length: 8 }, (_, index) => ({
      title: `Run ${index}`,
      kind: 'agent',
      scheduledAt: index,
      startedAt: index + 1,
      lateMs: 1,
      source: 'alarm',
      cold: true,
    }))
    const listed = compactScheduleList({ now: 10, tasks: [task, task], health, recent: runs })
    assert.equal(listed.tasks.length, 2)
    assert.equal(listed.recent.length, 3)
    assert.deepEqual(Object.keys(listed.recent[0]).sort(), ['kind', 'lateMs', 'source', 'title'])
    assert.ok(JSON.stringify(listed).length < 2500)
  })

  it('keeps work status compact by dropping todo ids and capping the report', () => {
    const status = compactWorkStatus({
      status: 'running',
      appId: 'app-1',
      app: 'App',
      queued: 1,
      todos: [
        todo('long-id-one', 'Build the main screen', 'completed'),
        todo('long-id-two', 'x'.repeat(300), 'in_progress'),
      ],
      report: 'y'.repeat(1200),
    })
    assert.equal(status.todos.length, 2)
    assert.deepEqual(Object.keys(status.todos[0]).sort(), ['content', 'status'])
    assert.ok(status.todos[1].content.length < 180)
    assert.ok(status.report && status.report.length < 470)
    assert.equal(status.status, 'running')
  })
})
