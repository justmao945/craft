import type { DevelopmentModel } from '../shared/development.ts'
import { OutputRateAccumulator } from '../shared/outputRate.ts'
import { addCost, modelCost, webRequestCost } from '../shared/pricing.ts'
import type { Money } from '../shared/pricing.ts'
import type { AgentConfig, TokenUsage } from '../shared/types.ts'
import type { ContextUsage } from './context.ts'
import type { AgentHooks } from './contracts.ts'
import { RoundLiveRate } from './liveRate.ts'
import type { TurnAccounting } from './runtimeTypes.ts'
import type { AgentRole } from './toolPolicy.ts'
import { assertDelegateAllowed } from './toolPolicy.ts'

/** One provider-reported round, in the form shared task totals and per-agent telemetry both need. */
export interface ReportedRound {
  provider: string
  model: string
  promptTokens: number
  completionTokens: number
  cacheHitTokens: number
  generationMs?: number
  /** Round start time for peak-price billing windows. */
  startedAt: number
}

function emptyTurn(): TurnAccounting {
  return {
    usage: { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 },
    outputRate: new OutputRateAccumulator(),
  }
}

/** Per-runtime accounting for the Development App. It observes only this agent's own rounds and
 *  streams, independent of the shared task totals that sum every agent in the run. */
export class AgentRunTelemetry {
  private readonly hooks: AgentHooks
  private readonly owner: string
  private readonly subagent: boolean
  private turn: TurnAccounting = emptyTurn()
  private active = false
  private hasData = false

  constructor(hooks: AgentHooks, owner: string, subagent: boolean) {
    this.hooks = hooks
    this.owner = owner
    this.subagent = subagent
  }

  /** Starts a fresh run for this runtime; a reused main runtime never carries a prior run's usage. */
  start(task?: string, at = Date.now()): void {
    this.turn = emptyTurn()
    this.active = true
    this.hasData = false
    this.hooks.onAgent?.({
      owner: this.owner, subagent: this.subagent, kind: 'start', startedAt: at,
      ...(task !== undefined ? { task } : {}),
    })
  }

  model(model: DevelopmentModel): void {
    if (!this.active) return
    this.hooks.onAgent?.({ owner: this.owner, subagent: this.subagent, kind: 'model', model })
  }

  /** A live rate view for one round; estimated tokens stay on this agent's own accumulator. */
  liveRate(): RoundLiveRate {
    return new RoundLiveRate(this.turn, (usage) => this.publish(usage))
  }

  recordRound(round: ReportedRound, cost: Money | undefined): void {
    if (!this.active) return
    const usage = this.turn.usage
    usage.input += round.promptTokens
    usage.output += round.completionTokens
    usage.cache += round.cacheHitTokens
    usage.requests = (usage.requests ?? 0) + 1
    usage.context = round.promptTokens
    addCost(usage, cost)
    const rate = this.turn.outputRate.add(round.completionTokens, round.generationMs)
    if (rate !== undefined) usage.outputRate = rate
    this.hasData = true
    this.publishLive()
  }

  recordWebRequest(config: Pick<AgentConfig, 'provider' | 'model'>): void {
    if (!this.active) return
    const usage = this.turn.usage
    usage.webRequests = (usage.webRequests ?? 0) + 1
    addCost(usage, webRequestCost(config.provider, config.model))
    this.hasData = true
    this.publishLive()
  }

  /** Emits the current own usage with a live estimate when one is active; no-op before any data. */
  publishLive(now = performance.now()): void {
    if (!this.active || !this.hasData) return
    const live = this.turn.outputRate.liveView(now)
    this.publish({
      ...this.turn.usage,
      ...(live.estimated && live.rate !== undefined ? { liveOutputRate: live.rate } : {}),
    })
  }

  finish(ok: boolean, error?: unknown): void {
    if (!this.active) return
    this.active = false
    const message = error === undefined ? undefined : error instanceof Error ? error.message : String(error)
    this.hooks.onAgent?.({
      owner: this.owner, subagent: this.subagent, kind: 'end', finishedAt: Date.now(), ok,
      ...(message ? { error: message } : {}),
    })
  }

  private publish(usage: TokenUsage): void {
    if (!this.active) return
    this.hasData = true
    this.hooks.onAgent?.({ owner: this.owner, subagent: this.subagent, kind: 'usage', usage })
  }
}

/** Announces a delegate queued behind concurrency; returns the owner its runtime will use. */
export function queueDelegateTelemetry(hooks: AgentHooks, task: string): string {
  const owner = crypto.randomUUID()
  hooks.onAgent?.({ owner, kind: 'queued', task })
  return owner
}

/** Ends a reserved delegate that never started, with its real preflight or scheduler error. */
export function failQueuedDelegate(hooks: AgentHooks, owner: string | undefined, error: unknown): void {
  if (!owner) return
  const message = error instanceof Error ? error.message : String(error)
  hooks.onAgent?.({
    owner, subagent: true, kind: 'end', finishedAt: Date.now(), ok: false,
    ...(message ? { error: message } : {}),
  })
}

/** Preflights a delegate's own subagent route. A reserved card that fails before its child starts
 *  ends immediately with the real error; a started child ends from its own task wrapper. */
export async function preflightSubagent<T extends { apiKey?: string }>(options: {
  role: AgentRole
  hasTurn: boolean
  aborted: () => boolean
  stopMessage: string
  loadConfig: () => Promise<T>
  hooks: AgentHooks
  owner?: string
}): Promise<T> {
  try {
    assertDelegateAllowed(options.role)
    if (!options.hasTurn) throw new Error('Delegation requires an active parent turn')
    if (options.aborted()) throw new Error(options.stopMessage)
    const config = await options.loadConfig()
    if (!config.apiKey) throw new Error('Add a model API key in Kaiwu Craft settings first')
    if (options.aborted()) throw new Error(options.stopMessage)
    return config
  } catch (error) {
    failQueuedDelegate(options.hooks, options.owner, error)
    throw error
  }
}

/** Applies one reported provider round to the shared task totals and mirrors it to the calling
 *  agent's own telemetry. Sibling agents keep independent usage and rates. */
export function recordReportedRound(
  turn: TurnAccounting,
  telemetry: AgentRunTelemetry | undefined,
  round: ReportedRound,
): ContextUsage {
  const cost = modelCost(round.provider, round.model, {
    promptTokens: round.promptTokens,
    cacheHitTokens: round.cacheHitTokens,
    completionTokens: round.completionTokens,
  }, round.startedAt)
  const usage: ContextUsage = {
    input: round.promptTokens,
    output: round.completionTokens,
    cache: round.cacheHitTokens,
    cacheRate: round.promptTokens > 0 ? round.cacheHitTokens / round.promptTokens * 100 : 0,
    ...(cost ? { cost: cost.amount, currency: cost.currency } : { costUnavailable: true }),
  }
  const totals = turn.usage
  totals.input += round.promptTokens
  totals.output += round.completionTokens
  totals.cache += round.cacheHitTokens
  totals.requests = (totals.requests ?? 0) + 1
  addCost(totals, cost)
  const rate = turn.outputRate.add(round.completionTokens, round.generationMs)
  if (rate !== undefined) totals.outputRate = rate
  telemetry?.recordRound(round, cost)
  return usage
}
