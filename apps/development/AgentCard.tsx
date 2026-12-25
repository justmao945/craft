import { memo, useMemo } from 'react'
import type { DevelopmentAgent } from '@craft/sdk'
import { LABELS } from './labels'
import { stripEllipsis } from './metrics'
import { agentCardView, type Metric } from './agentView'
import { AgentIcon, SubagentIcon } from './icons'
import { ElapsedText } from './LiveTime'

export const MetricGrid = memo(function MetricGrid({ metrics, testId }: { metrics: Metric[]; testId: string }) {
  return <dl className="dev-metrics" data-testid={testId}>
    {metrics.map((metric) => <div className={`dev-metric${metric.wide ? ' wide' : ''}`} key={metric.key}>
      <dt>{metric.label}</dt>
      <dd>{metric.elapsed ? <ElapsedText timing={metric.elapsed} /> : metric.value}</dd>
    </div>)}
  </dl>
})

/** One reusable card for the main agent and every subagent: identity, live state, action and own usage. */
export const AgentCard = memo(function AgentCard({ agent, testId }: { agent: DevelopmentAgent; testId: string }) {
  const view = useMemo(() => agentCardView(agent), [agent])
  const running = agent.status === 'running'
  const RoleIcon = agent.role === 'main' ? AgentIcon : SubagentIcon
  return <article
    className={`dev-agent-card ${agent.status}`}
    data-role={agent.role}
    data-status={agent.status}
    data-testid={testId}>
    <div className="dev-agent-head">
      <span className="dev-agent-role">
        <span className="dev-agent-glyph" aria-hidden="true"><RoleIcon /></span>
        <span className="dev-agent-role-text">
          <span className="dev-eyebrow">{view.roleLabel}</span>
          <span className={`dev-status ${agent.status}`}><i aria-hidden="true" />{view.statusLabel}</span>
        </span>
      </span>
    </div>
    <div className="dev-agent-model" data-testid={`${testId}-model`}>
      <span className="dev-agent-field-label">{LABELS.model}</span>
      <span className="dev-agent-model-text">{view.modelText}</span>
    </div>
    {view.task && <div className="dev-agent-task" data-testid={`${testId}-task`}>
      <span className="dev-agent-field-label">{LABELS.task}</span>
      <p>{view.task}</p>
    </div>}
    {view.action && <div
      className={`dev-agent-activity${running ? ' active' : ''}${view.retrying ? ' retrying' : ''}`}
      data-testid={`${testId}-activity`}>
      <span className="dev-action-text">{running ? stripEllipsis(view.action) : view.action}</span>
      {running && <span className="dev-action-dots" aria-hidden="true"><i /><i /><i /></span>}
    </div>}
    {view.error && <p className="dev-agent-error" data-testid={`${testId}-error`}>{view.error}</p>}
    <p className="dev-agent-usage-note">{LABELS.ownUsage}</p>
    <MetricGrid metrics={view.metrics} testId={`${testId}-metrics`} />
  </article>
})
