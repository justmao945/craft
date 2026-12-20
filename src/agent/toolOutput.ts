import type { ScheduleHealth, ScheduleRun } from '../platform/native'
import type { ScheduleTask } from '../shared/schedules'
import type { TodoItem } from '../shared/types'
import type { WorkSessionResult } from './contracts'

/** Bounds text returned by a tool; the marker makes truncation explicit to the model. */
export function capText(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…[truncated ${text.length - limit} chars]` : text
}

export const WEB_SEARCH_DEFAULT_RESULTS = 5
export const WEB_SEARCH_MAX_RESULTS = 6

export interface RawWebResult {
  title: string
  url: string
  snippet: string
  summary: string
  content: string
  site_name?: string | null
  date?: string | null
}

/** Search results stay broad enough to choose a source, then one page is read in detail. */
export function clampWebCount(count: number | undefined): number {
  if (!count || !Number.isFinite(count)) return WEB_SEARCH_DEFAULT_RESULTS
  return Math.min(WEB_SEARCH_MAX_RESULTS, Math.max(1, Math.floor(count)))
}

export function shapeWebSearchResults(results: readonly RawWebResult[], needContent: boolean) {
  return {
    results: results.slice(0, WEB_SEARCH_MAX_RESULTS).map((result) => ({
      title: capText(result.title, 160),
      url: result.url,
      snippet: capText(result.snippet, 180),
      summary: capText(result.summary, 360),
      ...(result.site_name ? { siteName: result.site_name } : {}),
      ...(result.date ? { date: result.date } : {}),
      ...(needContent ? { content: capText(result.content, 800) } : {}),
    })),
  }
}

export function shapeWebPage(title: string, content: string) {
  return { title: capText(title, 160), content: capText(content, 6000) }
}

export type CompactScheduleTask = {
  id: string
  title: string
  kind: ScheduleTask['kind']
  status: ScheduleTask['status']
  nextRunAt?: number
  recurrence?: string
  brief?: string
  lastResult?: string
  lastError?: string
}

export function compactScheduleTask(task: ScheduleTask): CompactScheduleTask {
  const recurrence = task.intervalValue > 0
    ? `every ${task.intervalValue}${task.intervalUnit === 'hours' ? 'h' : task.intervalUnit === 'days' ? 'd' : 'mo'}`
    : undefined
  return {
    id: task.id,
    title: capText(task.title, 80),
    kind: task.kind,
    status: task.status,
    ...(task.enabled && task.nextRunAt > 0 ? { nextRunAt: task.nextRunAt } : {}),
    ...(recurrence ? { recurrence } : {}),
    ...(task.brief ? { brief: capText(task.brief, 140) } : {}),
    ...(task.lastResult ? { lastResult: capText(task.lastResult, 240) } : {}),
    ...(task.lastError ? { lastError: capText(task.lastError, 160) } : {}),
  }
}

export function compactScheduleList(list: {
  now: number
  tasks: ScheduleTask[]
  health: ScheduleHealth
  recent: ScheduleRun[]
}) {
  return {
    now: list.now,
    health: list.health,
    tasks: list.tasks.map(compactScheduleTask),
    ...(list.recent.length > 0 ? {
      recent: list.recent.slice(0, 3).map((run) => ({
        title: run.title,
        kind: run.kind,
        source: run.source,
        lateMs: run.lateMs,
      })),
    } : {}),
  }
}

export type WorkTodoSummary = Pick<TodoItem, 'content' | 'status'>

export interface CompactWorkStatus {
  status: WorkSessionResult['status']
  appId?: string
  app?: string
  queued?: number
  todos: WorkTodoSummary[]
  report?: string
}

/** Status keeps the active plan readable without repeating item ids or a full old report. */
export function compactWorkStatus(input: {
  status: WorkSessionResult['status']
  appId?: string
  app?: string
  queued?: number
  todos: readonly TodoItem[]
  report?: string
}): CompactWorkStatus {
  return {
    status: input.status,
    ...(input.appId ? { appId: input.appId } : {}),
    ...(input.app ? { app: input.app } : {}),
    ...(input.queued !== undefined ? { queued: input.queued } : {}),
    todos: input.todos.map((item) => ({ content: capText(item.content, 100), status: item.status })),
    ...(input.report ? { report: capText(input.report, 400) } : {}),
  }
}
