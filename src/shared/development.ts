import type { CostCurrency, ProviderId } from './providers.ts'
import { modelInfo, providerInfo } from './providers.ts'
import type { AppIcon } from './types.ts'

export interface DevelopmentTodo {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** Catalog-resolved model identity safe to expose to the Development App; never includes keys. */
export interface DevelopmentModel {
  provider: ProviderId
  providerName: string
  /** Catalog model id, not a stored endpoint or wire value. */
  model: string
  modelName: string
  contextWindow: number
}

/** Resolves an actual runtime config or saved route through the allowlist catalog. */
export function developmentModelFromConfig(config: { provider: string; model: string; contextWindow?: number }): DevelopmentModel {
  const provider = providerInfo(config.provider)
  const model = modelInfo(provider.id, config.model)
  const contextWindow = typeof config.contextWindow === 'number' && Number.isFinite(config.contextWindow) && config.contextWindow > 0
    ? config.contextWindow
    : model.contextWindow
  return { provider: provider.id, providerName: provider.name, model: model.id, modelName: model.name, contextWindow }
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
  /** Real prompt tokens of the latest parent development round: the live context size. */
  context?: number
  /** Model output speed in tokens/second: provider completion tokens divided by cumulative time
   *  from each round's first output fragment (content/reasoning/tool-call) to its stream end.
   *  Tool, build and confirmation waits are excluded; absent when not measurable. */
  outputRate?: number
  /** Live streaming estimate while a round is producing tokens; UI must mark it as approximate.
   *  Removed when real usage calibrates the round; never written to finished task history. */
  liveOutputRate?: number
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
  /** Actual run model while running (or queued before it starts); saved route while idle. */
  developmentModel?: DevelopmentModel
  /** Actual subagent config used in this run; saved subagent route when none started or idle. */
  subagentModel?: DevelopmentModel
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
