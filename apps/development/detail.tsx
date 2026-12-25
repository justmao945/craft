import { useEffect, useState } from 'react'
import type { DevelopmentAgent, DevelopmentProject } from '@craft/sdk'
import { LABELS } from './labels'
import { formatTaskTime, formatTokens, formatUsageCost, progressOf, stateClass, stateLabel } from './metrics'
import { AgentCard, MetricGrid } from './AgentCard'
import { subagentSummary, taskTotalMetrics } from './agentView'
import { subagentCounts } from './view'
import { ProjectIcon } from './ProjectIcon'
import { CheckIcon, ChevronIcon, SubagentIcon } from './icons'

const PAGE_SIZE = 5

export function ProjectStatusPill({ project }: { project: DevelopmentProject }) {
  return <span className={`dev-status ${stateClass(project)}`}><i aria-hidden="true" />{stateLabel(project)}</span>
}

function SubagentsEntry({ project, onOpen }: { project: DevelopmentProject; onOpen: () => void }) {
  const agents = project.subagents ?? []
  const counts = subagentCounts(agents)
  return <button type="button" className="dev-subagents-entry" data-testid="development-subagents-entry" onClick={onOpen}>
    <span className="dev-entry-icon" aria-hidden="true"><SubagentIcon /></span>
    <span className="dev-entry-copy">
      <strong>{LABELS.subagents}</strong>
      <small>{subagentSummary(agents)}</small>
    </span>
    {counts.total > 0 && <span className="dev-badge" data-testid="development-subagents-count">{counts.total}</span>}
    <ChevronIcon className="dev-chevron" />
  </button>
}

function TaskTotalPanel({ project, now }: { project: DevelopmentProject; now: number }) {
  return <section className="dev-panel dev-task-total" data-testid="development-task-total">
    <header className="dev-panel-head">
      <h2>{LABELS.taskTotal}</h2>
      <span className="dev-scope">{LABELS.taskTotalScope}</span>
    </header>
    <MetricGrid metrics={taskTotalMetrics(project, now)} testId="development-task-total-metrics" />
  </section>
}

function TodoPanel({ project, total, done }: { project: DevelopmentProject; total: number; done: number }) {
  return <section className="dev-panel" data-testid="development-todos">
    <header className="dev-panel-head">
      <h2>{LABELS.todo}</h2>
      {total > 0 && <span className="dev-badge">{done}/{total}</span>}
    </header>
    {total === 0
      ? <p className="dev-muted">{project.completed ? LABELS.noTodosDone : LABELS.noTodos}</p>
      : <ol className="dev-timeline">
        {project.todos.map((item) => <li className={item.status} key={item.id}>
          <span className="dev-todo-mark" aria-hidden="true">
            {item.status === 'completed' ? <CheckIcon /> : item.status === 'in_progress' ? <i /> : null}
          </span>
          <span>{item.content}</span>
        </li>)}
      </ol>}
  </section>
}

function HistoryPanel({ history }: { history: NonNullable<DevelopmentProject['taskHistory']> }) {
  const [page, setPage] = useState(1)
  const pageCount = Math.max(1, Math.ceil(history.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const visible = history.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  useEffect(() => {
    if (page !== currentPage) setPage(currentPage)
  }, [page, currentPage])
  return <section className="dev-panel" data-testid="development-task-usage">
    <header className="dev-panel-head">
      <h2>{LABELS.taskRecords}</h2>
      <span className="dev-scope">{LABELS.taskTotalScope}</span>
      <span className="dev-badge">{history.length}</span>
    </header>
    <ul className="dev-records">
      {visible.map((record, index) => <li key={record.id ?? `${record.startedAt}-${index}`}>
        <div className="dev-record-head">
          <span className="dev-record-time"><time>{formatTaskTime(record.startedAt)}</time></span>
          <strong>{formatUsageCost(record)}</strong>
        </div>
        <div className="dev-record-grid">
          <span><em>{LABELS.cacheShort}</em><b>{Math.round(record.cacheRate)}%</b></span>
          <span><em>{LABELS.requests}</em><b>{record.requests}</b></span>
          <span><em>{LABELS.tokens}</em><b>{formatTokens(record.input)} / {formatTokens(record.output)}</b></span>
        </div>
      </li>)}
    </ul>
    {pageCount > 1 && <nav className="dev-pager" aria-label={LABELS.pagination} data-testid="development-pagination">
      <button type="button" className="dev-pager-button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
        <ChevronIcon className="dev-pager-chevron flip" />
        <span>{LABELS.prevPage}</span>
      </button>
      <span className="dev-pager-status" aria-live="polite" data-testid="development-page-status">
        {LABELS.pageOf(currentPage, pageCount)}
      </span>
      <button type="button" className="dev-pager-button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
        <span>{LABELS.nextPage}</span>
        <ChevronIcon className="dev-pager-chevron" />
      </button>
    </nav>}
  </section>
}

export function ProjectDetail({ project, now, onOpenSubagents }: {
  project: DevelopmentProject
  now: number
  onOpenSubagents: () => void
}) {
  const { total, done } = progressOf(project.todos)
  const history = (project.taskHistory ?? []).filter((record) => record.finishedAt !== undefined)
  const mainAgent: DevelopmentAgent = project.mainAgent ?? {
    id: 'main',
    role: 'main',
    status: project.state,
  }
  return <div className="dev-detail" data-testid={`development-project-${project.id}`}>
    <section className={`dev-hero ${stateClass(project)}`}>
      <div className="dev-hero-head">
        <ProjectIcon project={project} large />
        <div className="dev-hero-copy">
          <div className="dev-hero-title">
            <h2>{project.name}</h2>
            <ProjectStatusPill project={project} />
          </div>
        </div>
      </div>
    </section>
    <AgentCard agent={mainAgent} now={now} testId="development-main-agent" />
    <SubagentsEntry project={project} onOpen={onOpenSubagents} />
    {project.taskUsage && <TaskTotalPanel project={project} now={now} />}
    <TodoPanel project={project} total={total} done={done} />
    {history.length > 0 && <HistoryPanel history={history} />}
    {(project.taskUsage || history.length > 0) && <p className="dev-note">{LABELS.costNote}</p>}
  </div>
}

export function SubagentsView({ project, now }: { project: DevelopmentProject; now: number }) {
  const agents = project.subagents ?? []
  return <div className="dev-detail" data-testid="development-subagents-view">
    <header className="dev-subview-head">
      <span className="dev-eyebrow">{project.name}</span>
      <p className="dev-subview-summary" data-testid="development-subagents-summary">{subagentSummary(agents)}</p>
    </header>
    {agents.length === 0
      ? <section className="dev-empty dev-subagents-empty" data-testid="development-subagents-empty">
        <span className="dev-empty-art" aria-hidden="true"><SubagentIcon /></span>
        <strong>{LABELS.subagentsEmptyTitle}</strong>
        <p>{LABELS.subagentsEmptyHint}</p>
      </section>
      : <div className="dev-agent-list">
        {agents.map((agent) => <AgentCard key={agent.id} agent={agent} now={now} testId="development-subagent-agent" />)}
      </div>}
  </div>
}
