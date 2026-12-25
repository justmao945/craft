import { memo, useEffect, useMemo, useState } from 'react'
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

const SubagentsEntry = memo(function SubagentsEntry({ agents, onOpen }: {
  agents: readonly DevelopmentAgent[] | undefined
  onOpen: () => void
}) {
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
})

const TaskTotalPanel = memo(function TaskTotalPanel({ taskUsage, startedAt, completed, state }: {
  taskUsage: DevelopmentProject['taskUsage']
  startedAt: number
  completed?: boolean
  state: DevelopmentProject['state']
}) {
  const metrics = useMemo(
    () => taskTotalMetrics({ taskUsage, startedAt, completed, state }),
    [taskUsage, startedAt, completed, state],
  )
  return <section className="dev-panel dev-task-total" data-testid="development-task-total">
    <header className="dev-panel-head">
      <h2>{LABELS.taskTotal}</h2>
      <span className="dev-scope">{LABELS.taskTotalScope}</span>
    </header>
    <MetricGrid metrics={metrics} testId="development-task-total-metrics" />
  </section>
})

const TodoPanel = memo(function TodoPanel({ todos, completed }: {
  todos: DevelopmentProject['todos']
  completed?: boolean
}) {
  const { total, done } = progressOf(todos)
  return <section className="dev-panel" data-testid="development-todos">
    <header className="dev-panel-head">
      <h2>{LABELS.todo}</h2>
      {total > 0 && <span className="dev-badge">{done}/{total}</span>}
    </header>
    {total === 0
      ? <p className="dev-muted">{completed ? LABELS.noTodosDone : LABELS.noTodos}</p>
      : <ol className="dev-timeline">
        {todos.map((item) => <li className={item.status} key={item.id}>
          <span className="dev-todo-mark" aria-hidden="true">
            {item.status === 'completed' ? <CheckIcon /> : item.status === 'in_progress' ? <i /> : null}
          </span>
          <span>{item.content}</span>
        </li>)}
      </ol>}
  </section>
})

const HistoryPanel = memo(function HistoryPanel({ history }: { history: NonNullable<DevelopmentProject['taskHistory']> }) {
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
})

export function ProjectDetail({ project, onOpenSubagents }: {
  project: DevelopmentProject
  onOpenSubagents: () => void
}) {
  const history = useMemo(
    () => (project.taskHistory ?? []).filter((record) => record.finishedAt !== undefined),
    [project.taskHistory],
  )
  const mainAgent = useMemo<DevelopmentAgent>(
    () => project.mainAgent ?? { id: 'main', role: 'main', status: project.state },
    [project.mainAgent, project.state],
  )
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
    <AgentCard agent={mainAgent} testId="development-main-agent" />
    <SubagentsEntry agents={project.subagents} onOpen={onOpenSubagents} />
    {project.taskUsage && <TaskTotalPanel
      taskUsage={project.taskUsage}
      startedAt={project.startedAt}
      completed={project.completed}
      state={project.state}
    />}
    <TodoPanel todos={project.todos} completed={project.completed} />
    {history.length > 0 && <HistoryPanel history={history} />}
    {(project.taskUsage || history.length > 0) && <p className="dev-note">{LABELS.costNote}</p>}
  </div>
}

const EMPTY_AGENTS: readonly DevelopmentAgent[] = []

export const SubagentsView = memo(function SubagentsView({ name, agents }: {
  name: string
  agents: readonly DevelopmentAgent[] | undefined
}) {
  const list = agents ?? EMPTY_AGENTS
  return <div className="dev-detail" data-testid="development-subagents-view">
    <header className="dev-subview-head">
      <span className="dev-eyebrow">{name}</span>
      <p className="dev-subview-summary" data-testid="development-subagents-summary">{subagentSummary(list)}</p>
    </header>
    {list.length === 0
      ? <section className="dev-empty dev-subagents-empty" data-testid="development-subagents-empty">
        <span className="dev-empty-art" aria-hidden="true"><SubagentIcon /></span>
        <strong>{LABELS.subagentsEmptyTitle}</strong>
        <p>{LABELS.subagentsEmptyHint}</p>
      </section>
      : <div className="dev-agent-list">
        {list.map((agent) => <AgentCard key={agent.id} agent={agent} testId="development-subagent-agent" />)}
      </div>}
  </div>
})
