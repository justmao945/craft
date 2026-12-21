import type { CostCurrency } from './providers'
import type { AppIcon } from './types'

export interface DevelopmentTodo {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface DevelopmentTaskUsage {
  id?: string
  startedAt: number
  finishedAt?: number
  input: number
  output: number
  cache: number
  /** Cached prompt share as a 0-100 percentage. */
  cacheRate: number
  requests: number
  webRequests?: number
  /** Estimated cost at the provider's list prices, in `currency`. */
  cost: number
  /** Absent on older records, where it is CNY. */
  currency?: CostCurrency
}

export interface DevelopmentProject {
  id: string
  name: string
  /** The App's released or draft icon when one was authored. */
  icon?: AppIcon
  /** Published, idle, and without an unfinished task plan. */
  completed?: boolean
  state: 'running' | 'queued' | 'idle'
  queued: number
  /** When the current run was requested, in epoch milliseconds. */
  startedAt: number
  latestAction: string
  /** Latest model text stream (content or reasoning), already capped by the host; no tool history. */
  output: string
  todos: DevelopmentTodo[]
  /** Latest or currently running task's cache/cost record. */
  taskUsage?: DevelopmentTaskUsage
  /** Recent task records, newest first (the running task first when present). */
  taskHistory?: DevelopmentTaskUsage[]
}

export interface DevelopmentSnapshot {
  generatedAt?: number
  projects: DevelopmentProject[]
}
