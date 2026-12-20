import type { AppIcon, TodoItem } from '../shared/types'

/** What an App's icon and the Apps progress sheet need; includes plans, live work and draft version switches. */
export type DevelopmentState = 'working' | 'queued' | 'waiting' | 'paused' | 'idle' | 'done'

export interface DevelopmentInput {
  id: string
  name: string
  icon: AppIcon | string
  tone: string
  todos: readonly TodoItem[]
  busy: boolean
  queued: number
  waiting: boolean
  hasRelease: boolean
  hasDraft: boolean
}

export interface DevelopmentEntry {
  id: string
  name: string
  icon: AppIcon | string
  tone: string
  completed: number
  total: number
  /** 0-100 for this App's plan. */
  percent: number
  state: DevelopmentState
  /** The in-progress step, or the next pending one. */
  current?: string
  queued: number
  hasRelease: boolean
  hasDraft: boolean
}

export interface DevelopmentProgress {
  completed: number
  total: number
  /** 0-100 aggregated across Apps with task plans. */
  percent: number
  active: boolean
  entries: DevelopmentEntry[]
}

const STATE_ORDER: Record<DevelopmentState, number> = {
  working: 0,
  queued: 1,
  waiting: 2,
  paused: 3,
  idle: 4,
  done: 5,
}

/** Aggregates every App's persisted plan plus a newly starting App whose plan is not written yet. */
export function summarizeDevelopment(inputs: readonly DevelopmentInput[]): DevelopmentProgress {
  const entries: DevelopmentEntry[] = []
  for (const input of inputs) {
    const live = input.busy || input.queued > 0 || input.waiting
    if (!input.todos.length && !live && !input.hasRelease && !input.hasDraft) continue
    const total = input.todos.length
    const completed = input.todos.reduce((count, item) => count + (item.status === 'completed' ? 1 : 0), 0)
    const current = input.todos.find((item) => item.status === 'in_progress') ?? input.todos.find((item) => item.status === 'pending')
    const state: DevelopmentState = input.waiting
      ? 'waiting'
      : input.busy
        ? 'working'
        : input.queued > 0
          ? 'queued'
          : total === 0
            ? 'idle'
            : completed === total
              ? 'done'
              : 'paused'
    entries.push({
      id: input.id,
      name: input.name,
      icon: input.icon,
      tone: input.tone,
      completed,
      total,
      percent: total ? completed / total * 100 : 0,
      state,
      current: current?.content,
      queued: input.queued,
      hasRelease: input.hasRelease,
      hasDraft: input.hasDraft,
    })
  }
  entries.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state])
  const total = entries.reduce((sum, entry) => sum + entry.total, 0)
  const completed = entries.reduce((sum, entry) => sum + entry.completed, 0)
  return {
    completed,
    total,
    percent: total ? completed / total * 100 : 0,
    active: entries.some((entry) => entry.state === 'working' || entry.state === 'queued'),
    entries,
  }
}

/** Cheap identity for useSyncExternalStore: changes only when visible progress changes. */
export function developmentFingerprint(progress: DevelopmentProgress): string {
  const entries = progress.entries.map((entry) =>
    `${entry.id}:${entry.completed}/${entry.total}:${entry.state}:${entry.queued}:${entry.hasRelease ? 1 : 0}${entry.hasDraft ? 1 : 0}:${entry.current ?? ''}`)
  return `${progress.active ? 1 : 0}:${progress.completed}/${progress.total}|${entries.join('|')}`
}
