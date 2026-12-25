import type { AgentActivity, AgentTelemetryEvent } from '../agent/contracts.ts'
import type {
  DevelopmentAgent, DevelopmentAgentStatus, DevelopmentAgentUsage, DevelopmentModel,
} from '../shared/development.ts'
import { sanitizeOutputRate } from '../shared/outputRate.ts'
import type { CostCurrency } from '../shared/providers.ts'
import type { TokenUsage } from '../shared/types.ts'

const TEXT_LIMIT = 240

function excerpt(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > TEXT_LIMIT ? `${trimmed.slice(0, TEXT_LIMIT - 1)}…` : trimmed
}

/** Sanitizes one agent's own usage for the Development App; absent values stay absent. */
export function agentUsageView(source: TokenUsage | undefined): DevelopmentAgentUsage | undefined {
  if (!source) return undefined
  const input = Math.max(0, source.input || 0)
  const output = Math.max(0, source.output || 0)
  const cache = Math.min(input, Math.max(0, source.cache || 0))
  const costs: Partial<Record<CostCurrency, number>> = {}
  if (source.costs) {
    for (const currency of ['CNY', 'USD'] as const) {
      const amount = source.costs[currency]
      if (typeof amount === 'number' && Number.isFinite(amount)) costs[currency] = Math.max(0, amount)
    }
  }
  const currencies = (['CNY', 'USD'] as const).filter((currency) => typeof costs[currency] === 'number')
  const rawCost = typeof source.cost === 'number' && Number.isFinite(source.cost) ? Math.max(0, source.cost) : undefined
  const cost = rawCost ?? (currencies.length === 1 ? costs[currencies[0]] : undefined)
  const currency = source.currency ?? (currencies.length === 1 ? currencies[0] : undefined)
  const context = typeof source.context === 'number' && Number.isFinite(source.context) && source.context > 0 ? source.context : undefined
  const outputRate = sanitizeOutputRate(source.outputRate)
  const liveOutputRate = sanitizeOutputRate(source.liveOutputRate)
  return {
    input,
    output,
    cache,
    cacheRate: input > 0 ? cache / input * 100 : 0,
    requests: Math.max(0, source.requests ?? 0),
    ...(source.webRequests && source.webRequests > 0 ? { webRequests: source.webRequests } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(currency ? { currency } : {}),
    ...(currencies.length ? { costs } : {}),
    ...(source.costUnavailable ? { costUnavailable: true } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(outputRate !== undefined ? { outputRate } : {}),
    ...(liveOutputRate !== undefined ? { liveOutputRate } : {}),
  }
}

interface AgentRecord {
  id: string
  role: 'main' | 'subagent'
  status: DevelopmentAgentStatus
  model?: DevelopmentModel
  task?: string
  statusText?: string
  retry?: { id: string; text: string }
  startedAt?: number
  finishedAt?: number
  error?: string
  usage?: TokenUsage
}

export interface AgentRosterView {
  main?: DevelopmentAgent
  subagents: DevelopmentAgent[]
}

/** Current run's per-agent telemetry: the main runtime and every delegate child it queued or
 *  started. Children keep their terminal state until the run ends; a new run resets the roster. */
export class AgentRoster {
  /** Changes whenever visible roster telemetry changes; the Development feed keys snapshots on it. */
  revision = 0
  private readonly records = new Map<string, AgentRecord>()

  reset(): void {
    this.records.clear()
    this.revision += 1
  }

  apply(event: AgentTelemetryEvent): void {
    if (event.kind === 'queued') {
      if (this.records.has(event.owner)) return
      this.records.set(event.owner, {
        id: event.owner, role: 'subagent', status: 'queued', task: excerpt(event.task),
      })
      this.revision += 1
      return
    }
    const existing = this.records.get(event.owner)
    if (event.kind === 'start') {
      const record: AgentRecord = existing ?? { id: event.owner, role: event.subagent ? 'subagent' : 'main', status: 'running' }
      record.role = event.subagent ? 'subagent' : 'main'
      record.status = 'running'
      record.startedAt = event.startedAt
      delete record.finishedAt
      delete record.error
      delete record.retry
      delete record.statusText
      delete record.usage
      if (event.task !== undefined) record.task = excerpt(event.task)
      this.records.set(event.owner, record)
      this.revision += 1
      return
    }
    if (!existing) return
    if (event.kind === 'model') {
      existing.model = event.model
    } else if (event.kind === 'usage') {
      existing.usage = event.usage
    } else if (event.kind === 'end') {
      existing.status = event.ok ? 'completed' : 'failed'
      existing.finishedAt = event.finishedAt
      delete existing.retry
      delete existing.statusText
      if (!event.ok && event.error) existing.error = excerpt(event.error)
      if (!event.subagent) {
        for (const child of this.records.values()) {
          if (child.role !== 'subagent' || (child.status !== 'queued' && child.status !== 'running')) continue
          child.status = 'failed'
          child.finishedAt = event.finishedAt
          delete child.retry
          delete child.statusText
          child.error = excerpt(event.error || 'Run ended before this subagent finished')
        }
      }
    }
    this.revision += 1
  }

  /** Owner-scoped action/retry updates; terminal outcomes come from `apply`'s end event. */
  activity(event: AgentActivity): void {
    const record = this.records.get(event.owner)
    if (!record) return
    if (event.kind === 'status') {
      record.statusText = event.text
    } else if (event.kind === 'retry') {
      record.retry = { id: event.retryId, text: event.text }
    } else if (event.kind === 'retryEnd') {
      if (record.retry?.id !== event.retryId) return
      delete record.retry
    } else {
      delete record.retry
      delete record.statusText
    }
    this.revision += 1
  }

  view(): AgentRosterView {
    let main: DevelopmentAgent | undefined
    const subagents: DevelopmentAgent[] = []
    for (const record of this.records.values()) {
      const agent = agentView(record)
      if (record.role === 'main') main = agent
      else subagents.push(agent)
    }
    return { main, subagents }
  }
}

function agentView(record: AgentRecord): DevelopmentAgent {
  const action = record.retry?.text ?? record.statusText
  const usage = agentUsageView(record.usage)
  return {
    id: record.id,
    role: record.role,
    status: record.status,
    ...(record.model ? { model: record.model } : {}),
    ...(record.task !== undefined ? { task: record.task } : {}),
    ...(action ? { action } : {}),
    ...(record.retry ? { retrying: true } : {}),
    ...(record.startedAt !== undefined ? { startedAt: record.startedAt } : {}),
    ...(record.finishedAt !== undefined ? { finishedAt: record.finishedAt } : {}),
    ...(record.error ? { error: record.error } : {}),
    ...(usage ? { usage } : {}),
  }
}

/** Main agent card input: actual run telemetry while running, saved route while idle/queued. */
export function mainAgentOf(
  active: DevelopmentAgent | undefined,
  state: 'running' | 'queued' | 'idle',
  savedModel: DevelopmentModel | undefined,
  fallback: { action?: string; startedAt?: number } = {},
): DevelopmentAgent {
  if (state === 'running' && active?.role === 'main') {
    return {
      ...active,
      ...(!active.model && savedModel ? { model: savedModel } : {}),
      ...(!active.action && fallback.action ? { action: fallback.action } : {}),
    }
  }
  if (state === 'running') {
    return {
      id: 'main',
      role: 'main',
      status: 'running',
      ...(savedModel ? { model: savedModel } : {}),
      ...(fallback.action ? { action: fallback.action } : {}),
      ...(fallback.startedAt ? { startedAt: fallback.startedAt } : {}),
    }
  }
  return {
    id: 'main',
    role: 'main',
    status: state,
    ...(savedModel ? { model: savedModel } : {}),
  }
}
