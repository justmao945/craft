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
  /** Some billed usage had no published price (e.g. an unpublished per-request fee). */
  costUnavailable?: boolean
  /** Real prompt tokens of the latest parent development round: the live context size. */
  context?: number
  /** Model output speed in tokens/second: provider completion tokens divided by cumulative time
   *  from each round's first output fragment (content/reasoning/tool-call) to its last output
   *  fragment. Prefill, tool/build/confirmation waits and post-generation stream trailer/EOF
   *  waits are excluded; absent when not measurable. */
  outputRate?: number
  /** Live streaming estimate while a round is producing tokens; UI must mark it as approximate.
   *  Removed when real usage calibrates the round; never written to finished task history. */
  liveOutputRate?: number
}

/** Live usage of one agent runtime: its own rounds and streams, never a sibling's or the task total. */
export interface DevelopmentAgentUsage {
  input: number
  output: number
  cache: number
  /** Cached prompt share as a 0-100 percentage. */
  cacheRate: number
  requests: number
  webRequests?: number
  cost?: number
  currency?: CostCurrency
  costs?: Partial<Record<CostCurrency, number>>
  costUnavailable?: boolean
  /** Real prompt tokens of this agent's latest round: its own live context size. */
  context?: number
  /** This agent's own measured output speed in tokens/second; absent when not measurable. */
  outputRate?: number
  /** Live streaming estimate for this agent while a round produces tokens; UI marks it approximate. */
  liveOutputRate?: number
}

export type DevelopmentAgentStatus = 'queued' | 'running' | 'completed' | 'failed' | 'idle'

/** One model-backed agent of a Development run: the main agent or a delegate child. */
export interface DevelopmentAgent {
  /** Stable runtime owner for this run, shared by queued -> running -> terminal updates. */
  id: string
  role: 'main' | 'subagent'
  status: DevelopmentAgentStatus
  /** Actual catalog-resolved model when started; absent while a queued child has not started. */
  model?: DevelopmentModel
  /** Delegate subtask brief, when this card is a subagent. */
  task?: string
  /** Latest readable action; never includes credentials. */
  action?: string
  /** True while the latest action is an active network-retry status. */
  retrying?: boolean
  startedAt?: number
  finishedAt?: number
  /** Failure text when the agent ended unsuccessfully. */
  error?: string
  /** This agent's own usage; absent before its first live estimate or reported round. */
  usage?: DevelopmentAgentUsage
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
  /** Main development agent: actual run telemetry while running, saved route when idle. */
  mainAgent?: DevelopmentAgent
  /** Current run's delegate children in creation order, terminal ones kept until the run ends. */
  subagents?: DevelopmentAgent[]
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
