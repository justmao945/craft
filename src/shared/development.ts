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
  /** Estimated cost when all rounds share one currency, at the model's list prices. */
  cost?: number
  /** Absent on older records, where it is CNY. */
  currency?: CostCurrency
  /** Per-currency totals when providers/models with different currencies were mixed. */
  costs?: Partial<Record<CostCurrency, number>>
  /** Some rounds had no official per-token price (subscription plans). */
  costUnavailable?: boolean
  /** Model output speed in tokens/second: provider completion tokens divided by cumulative time
   *  from each round's first output fragment (content/reasoning/tool-call) to its stream end.
   *  Tool, build and confirmation waits are excluded; absent when not measurable. */
  outputRate?: number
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
  todos: DevelopmentTodo[]
  /** Running task's usage (zeroed until its first round reports), or the latest finished task's usage when idle. */
  taskUsage?: DevelopmentTaskUsage
  /** Finished task records, newest first; never includes the running task. */
  taskHistory?: DevelopmentTaskUsage[]
}

export interface DevelopmentSnapshot {
  generatedAt?: number
  projects: DevelopmentProject[]
}
