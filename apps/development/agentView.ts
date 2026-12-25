import type {
  DevelopmentAgent, DevelopmentAgentStatus, DevelopmentProject,
} from '@craft/sdk'
import { LABELS } from './labels'
import {
  formatRate, formatTokens, formatUsageCost, modelLabel, speedView, workingTiming,
  type ElapsedTiming,
} from './metrics'
import { subagentCounts, type SubagentCounts } from './view'

export interface Metric {
  key: string
  label: string
  value: string
  elapsed?: ElapsedTiming
  wide?: boolean
}

export interface AgentCardView {
  roleLabel: string
  statusLabel: string
  modelText: string
  task?: string
  action?: string
  retrying: boolean
  error?: string
  metrics: Metric[]
}

export function agentStatusLabel(status: DevelopmentAgentStatus): string {
  if (status === 'running') return LABELS.running
  if (status === 'queued') return LABELS.queued
  if (status === 'completed') return LABELS.completed
  if (status === 'failed') return LABELS.failed
  return LABELS.idle
}

export function agentElapsedTiming(agent: DevelopmentAgent): ElapsedTiming | undefined {
  if (agent.startedAt === undefined || agent.startedAt <= 0) return undefined
  if (agent.status === 'running') return { startedAt: agent.startedAt, ticking: true }
  if (agent.finishedAt !== undefined) return { startedAt: agent.startedAt, finishedAt: agent.finishedAt, ticking: false }
  return undefined
}

export function agentContext(agent: DevelopmentAgent): string {
  const used = agent.usage?.context
  if (typeof used !== 'number' || !Number.isFinite(used) || used <= 0) return '—'
  const window = agent.model?.contextWindow
  if (typeof window !== 'number' || !(window > 0)) return formatTokens(used)
  const percent = Math.round(used / window * 1000) / 10
  return `${formatTokens(used)} / ${formatTokens(window)} · ${percent.toFixed(1)}%`
}

function agentSpeedMetric(agent: DevelopmentAgent): Metric {
  const live = agent.usage?.liveOutputRate
  if (typeof live === 'number' && Number.isFinite(live) && live > 0) {
    return { key: 'speed', label: LABELS.speedEstimated, value: formatRate(live, true) }
  }
  const real = agent.usage?.outputRate
  if (typeof real === 'number' && Number.isFinite(real) && real > 0) {
    return { key: 'speed', label: LABELS.speed, value: formatRate(real, false) }
  }
  return { key: 'speed', label: LABELS.speed, value: '—' }
}

export function agentMetrics(agent: DevelopmentAgent): Metric[] {
  const usage = agent.usage
  const reported = !!usage && usage.requests > 0
  const activeRequests = !!usage && (usage.requests > 0 || (usage.webRequests ?? 0) > 0)
  const elapsed = agentElapsedTiming(agent)
  return [
    { key: 'context', label: LABELS.context, value: agentContext(agent), wide: true },
    { key: 'elapsed', label: LABELS.elapsed, value: elapsed ? '' : '—', ...(elapsed ? { elapsed } : {}) },
    agentSpeedMetric(agent),
    { key: 'tokens', label: LABELS.tokensFlow, value: reported ? `${formatTokens(usage.input)} / ${formatTokens(usage.output)}` : '—' },
    { key: 'cache', label: LABELS.cacheHit, value: reported && usage.input > 0 ? `${Math.round(usage.cacheRate)}%` : '—' },
    { key: 'requests', label: LABELS.requests, value: activeRequests ? String(usage.requests) : '—' },
    { key: 'web', label: LABELS.webRequests, value: usage?.webRequests && usage.webRequests > 0 ? String(usage.webRequests) : '—' },
    { key: 'cost', label: LABELS.cost, value: formatUsageCost(agent.usage), wide: true },
  ]
}

export function agentCardView(agent: DevelopmentAgent): AgentCardView {
  return {
    roleLabel: agent.role === 'main' ? LABELS.mainAgent : LABELS.subagent,
    statusLabel: agentStatusLabel(agent.status),
    modelText: agent.model ? modelLabel(agent.model) : '—',
    ...(agent.task !== undefined ? { task: agent.task } : {}),
    ...(agent.action ? { action: agent.action } : {}),
    retrying: agent.retrying === true,
    ...(agent.error ? { error: agent.error } : {}),
    metrics: agentMetrics(agent),
  }
}

/** Aggregate task metrics across the main agent and all its subagents, clearly scoped in the UI. */
export function taskTotalMetrics(project: Pick<DevelopmentProject, 'taskUsage' | 'startedAt' | 'completed' | 'state'>): Metric[] {
  const usage = project.taskUsage
  const reported = !!usage && ((usage.requests ?? 0) > 0 || usage.input > 0 || usage.output > 0 || (usage.webRequests ?? 0) > 0)
  const speed = speedView(project)
  const elapsed = workingTiming(project)
  return [
    { key: 'elapsed', label: LABELS.workingTime, value: elapsed ? '' : '—', ...(elapsed ? { elapsed } : {}) },
    { key: 'speed', label: speed.label, value: speed.value },
    { key: 'tokens', label: LABELS.tokensFlow, value: reported ? `${formatTokens(usage.input)} / ${formatTokens(usage.output)}` : '—' },
    { key: 'cache', label: LABELS.cacheHit, value: reported && usage.input > 0 ? `${Math.round(usage.cacheRate)}%` : '—' },
    { key: 'requests', label: LABELS.requests, value: reported ? String(usage.requests) : '—' },
    { key: 'web', label: LABELS.webRequests, value: usage?.webRequests && usage.webRequests > 0 ? String(usage.webRequests) : '—' },
    { key: 'cost', label: LABELS.cost, value: reported ? formatUsageCost(usage) : '—', wide: true },
  ]
}

export function subagentSummary(agents: readonly DevelopmentAgent[] | undefined): string {
  const counts: SubagentCounts = subagentCounts(agents)
  if (counts.total === 0) return LABELS.noSubagents
  const parts: string[] = []
  if (counts.running) parts.push(`${counts.running} ${LABELS.running}`)
  if (counts.queued) parts.push(`${counts.queued} ${LABELS.queued}`)
  if (counts.completed) parts.push(`${counts.completed} ${LABELS.completed}`)
  if (counts.failed) parts.push(`${counts.failed} ${LABELS.failed}`)
  return parts.join(' · ')
}
