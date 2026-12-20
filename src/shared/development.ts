import type { AppIcon } from './types'

export interface DevelopmentTodo {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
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
}

export interface DevelopmentSnapshot {
  generatedAt?: number
  projects: DevelopmentProject[]
}
