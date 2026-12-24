import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { development } from '@craft/sdk'
import type { DevelopmentProject, DevelopmentSnapshot } from '@craft/sdk'
import { LABELS, ZH } from './labels'
import {
  contextView, formatTaskTime, formatTokens, formatUsageCost,
  modelLabel, progressOf, speedView, stateClass, stateLabel, stripEllipsis, toneOf, workingTime,
} from './metrics'
import './base.css'
import './styles.css'

const PAGE_SIZE = 5

function BackIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7" /></svg>
}

function ChevronIcon({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5" /></svg>
}

function CheckIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
}

function SparkleIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.5 14 9l5.5 2L14 13l-2 5.5L10 13l-5.5-2L10 9l2-5.5Z" />
    <path d="m18.5 15.5.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
    <path d="m5.5 16.5.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6.6-1.6Z" />
  </svg>
}

function ProjectIcon({ project, large = false }: { project: DevelopmentProject; large?: boolean }) {
  const initial = Array.from(project.name.trim())[0] || '?'
  const iconSrc = project.icon ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(project.icon.svg)}` : undefined
  return <span
    className={`dev-app-icon${large ? ' lg' : ''}${project.icon ? ' custom' : ` tone-${toneOf(project.id)}`}`}
    style={project.icon ? { background: project.icon.background } : undefined}
    aria-hidden="true">
    {iconSrc ? <img src={iconSrc} alt="" draggable={false} /> : <span>{initial}</span>}
  </span>
}

function StatusPill({ project }: { project: DevelopmentProject }) {
  return <span className={`dev-status ${stateClass(project)}`}><i aria-hidden="true" />{stateLabel(project)}</span>
}

function SummaryRing({ percent, active }: { percent?: number; active: boolean }) {
  if (percent === undefined) {
    return <span className={`dev-ring dev-ring-icon${active ? '' : ' complete'}`} aria-hidden="true">
      {active ? <SparkleIcon /> : <CheckIcon />}
    </span>
  }
  const radius = 25
  const circumference = 2 * Math.PI * radius
  const value = Math.max(0, Math.min(100, Math.round(percent)))
  return <span className={`dev-ring${value >= 100 ? ' complete' : ''}`} role="img" aria-label={`${value}%`}>
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle className="dev-ring-track" cx="32" cy="32" r={radius} />
      <circle className="dev-ring-fill" cx="32" cy="32" r={radius}
        strokeDasharray={`${circumference} ${circumference}`}
        strokeDashoffset={circumference * (1 - value / 100)} />
    </svg>
    <b>{value}%</b>
  </span>
}

function SummaryCard({ projects }: { projects: DevelopmentProject[] }) {
  const activeProjects = projects.filter((project) => !project.completed)
  const activeCount = activeProjects.length
  const completedCount = projects.length - activeCount
  const { total, done } = progressOf(activeProjects.flatMap((project) => project.todos))
  const records = projects.reduce((sum, project) => sum + (project.taskHistory?.length ?? 0), 0)
  const queued = projects.reduce((sum, project) => sum + project.queued, 0)
  const details: string[] = []
  if (total > 0) details.push(`Todo ${done}/${total}`)
  if (activeCount > 0 && completedCount > 0) {
    details.push(ZH ? `${completedCount} 个已完成` : `${completedCount} completed`)
  }
  if (queued > 0) details.push(ZH ? `${queued} 个排队` : `${queued} queued`)
  if (records > 0) details.push(ZH ? `${records} 条记录` : `${records} ${records === 1 ? 'record' : 'records'}`)
  return <section className="dev-summary" data-testid="development-summary">
    <SummaryRing percent={total > 0 ? done / total * 100 : undefined} active={activeCount > 0} />
    <div className="dev-summary-copy">
      <span className="dev-eyebrow">{LABELS.overview}</span>
      <strong>{activeCount > 0 ? (ZH ? `${activeCount} 个进行中` : `${activeCount} active`) : LABELS.allDone}</strong>
      {details.length > 0 && <small>{details.join(' · ')}</small>}
    </div>
  </section>
}

function TaskRow({ project, onOpen }: { project: DevelopmentProject; onOpen: () => void }) {
  const cls = stateClass(project)
  return <button type="button" className={`dev-task ${cls}`} data-testid={`development-task-${project.id}`} onClick={onOpen}>
    <ProjectIcon project={project} />
    <span className="dev-task-body">
      <span className="dev-task-head">
        <strong className="dev-task-name">{project.name}</strong>
        <StatusPill project={project} />
      </span>
    </span>
    <ChevronIcon className="dev-chevron" />
  </button>
}

function ProjectDetail({ project, now }: { project: DevelopmentProject; now: number }) {
  const [page, setPage] = useState(1)
  const { total, done, percent } = progressOf(project.todos)
  const running = !project.completed && project.state === 'running'
  const action = project.completed
    ? ''
    : project.latestAction || (running ? LABELS.thinking : '')
  const history = (project.taskHistory ?? []).filter((record) => record.finishedAt !== undefined)
  const pageCount = Math.max(1, Math.ceil(history.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const visible = history.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  useEffect(() => {
    if (page !== currentPage) setPage(currentPage)
  }, [page, currentPage])
  const usage = project.taskUsage
  const speed = speedView(project)
  const context = contextView(project)
  const metrics = [
    { label: LABELS.workingTime, value: workingTime(project, now), testid: 'development-working-time' },
    { label: speed.label, value: speed.value, testid: 'development-speed', estimated: speed.estimated },
    { label: LABELS.cacheHit, value: usage ? `${Math.round(usage.cacheRate)}%` : '—' },
    { label: LABELS.requests, value: usage ? String(usage.requests) : '—' },
    { label: LABELS.tokens, value: usage ? `${formatTokens(usage.input)} / ${formatTokens(usage.output)}` : '—' },
    { label: LABELS.cost, value: usage ? formatUsageCost(usage) : '—' },
  ]
  const cls = stateClass(project)
  return <div className="dev-detail" data-testid={`development-project-${project.id}`}>
    <section className={`dev-hero ${cls}`}>
      <div className="dev-hero-head">
        <ProjectIcon project={project} large />
        <div className="dev-hero-copy">
          <div className="dev-hero-title">
            <h2>{project.name}</h2>
            <StatusPill project={project} />
          </div>
        </div>
      </div>
      <div className="dev-hero-models" data-testid="development-models">
        <div className="dev-model-row">
          <span>{LABELS.developmentModel}</span>
          <strong data-testid="development-model">{modelLabel(project.developmentModel)}</strong>
        </div>
        <div className="dev-model-row">
          <span>{LABELS.subagentModel}</span>
          <strong data-testid="development-subagent-model">{modelLabel(project.subagentModel)}</strong>
        </div>
      </div>
      <div className={`dev-context${context.waiting ? ' waiting' : ''}`} data-testid="development-context">
        <div className="dev-context-head">
          <span>{LABELS.context}</span>
          <b data-testid="development-context-value">{context.value}</b>
        </div>
        {context.percent !== undefined && <div className="dev-context-bar" aria-hidden="true">
          <i style={{ width: `${Math.min(100, Math.max(0, context.percent))}%` }} />
        </div>}
      </div>
      {total > 0 && <div className="dev-hero-progress">
        <div className="dev-hero-progress-head"><span>{LABELS.todo}</span><b>{done}/{total}</b></div>
        <div className="dev-bar" aria-hidden="true"><i className={done === total ? 'complete' : ''} style={{ width: `${percent}%` }} /></div>
      </div>}
      {action && <div className={`dev-hero-activity${running ? ' active' : ''}`} data-testid="development-activity">
        <span className={`dev-action-text${running ? ' running' : ''}`}>{running ? stripEllipsis(action) : action}</span>
        {running && <span className="dev-action-dots" aria-hidden="true"><i /><i /><i /></span>}
      </div>}
      <dl className="dev-hero-stats" aria-label={LABELS.metrics}>
        {metrics.map((metric) => <div className="dev-hero-metric" key={metric.label}>
          <dt>{metric.label}</dt>
          <dd data-testid={metric.testid}>{metric.value}</dd>
        </div>)}
      </dl>
    </section>

    <section className="dev-panel">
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

    {history.length > 0 && <section className="dev-panel" data-testid="development-task-usage">
      <header className="dev-panel-head">
        <h2>{LABELS.taskRecords}</h2>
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
      <p className="dev-note">{LABELS.costNote}</p>
    </section>}
  </div>
}

function DevelopmentApp() {
  const [snapshot, setSnapshot] = useState<DevelopmentSnapshot>(() => {
    try {
      return development.snapshot()
    } catch {
      return { projects: [] }
    }
  })
  const [now, setNow] = useState(() => Date.now())
  const [failed, setFailed] = useState(false)
  const [selectedId, setSelectedId] = useState<string | undefined>(() => development.initialTaskId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listScroll = useRef(0)
  const lastSnapshot = useRef<string | undefined>(undefined)
  const selected = selectedId ? snapshot.projects.find((project) => project.id === selectedId) : undefined
  const activeProjects = snapshot.projects.filter((project) => !project.completed)
  const completedProjects = snapshot.projects.filter((project) => project.completed)
  const running = !!selected && !selected.completed && selected.state === 'running'

  useEffect(() => {
    let active = true
    const load = () => {
      if (document.hidden) return
      try {
        const next = development.snapshot()
        if (!active) return
        setFailed(false)
        const key = JSON.stringify(next)
        if (key === lastSnapshot.current) return
        lastSnapshot.current = key
        setSnapshot(next)
        setNow(Date.now())
      } catch {
        if (active) setFailed(true)
      }
    }
    const onVisibility = () => { if (!document.hidden) load() }
    load()
    const timer = window.setInterval(load, 750)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // The clock ticks locally once per second only while a running detail is visible; snapshots
  // still refresh the rate as streamed usage arrives, without re-rendering on every frame.
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [selectedId, running])

  useEffect(() => {
    window.craftSystemBack = () => {
      if (!selectedId) return false
      setSelectedId(undefined)
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [selectedId])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = selectedId ? 0 : listScroll.current
  }, [selectedId])

  const openProject = (id: string) => {
    listScroll.current = scrollRef.current?.scrollTop ?? 0
    setSelectedId(id)
  }

  return <main className="dev-root">
    <header className="dev-nav">
      {selected && <button type="button" className="dev-back" aria-label={ZH ? '返回' : 'Back'} onClick={() => setSelectedId(undefined)}>
        <BackIcon />
      </button>}
      <h1>{selected ? selected.name : LABELS.title}</h1>
    </header>
    <div className="dev-scroll" ref={scrollRef}>
      {failed && <p className="dev-notice" role="status">{LABELS.unavailable}</p>}
      {selected
        ? <ProjectDetail key={selected.id} project={selected} now={now} />
        : snapshot.projects.length === 0
          ? <section className="dev-empty" data-testid="development-empty">
            <span className="dev-empty-art" aria-hidden="true"><SparkleIcon /></span>
            <strong>{LABELS.empty}</strong>
            <p>{LABELS.emptyHint}</p>
          </section>
          : <>
            <SummaryCard projects={snapshot.projects} />
            {activeProjects.length > 0 && <section className="dev-group" aria-labelledby="dev-active-title">
              <header className="dev-group-head">
                <h2 id="dev-active-title">{LABELS.active}</h2>
                <span>{activeProjects.length}</span>
              </header>
              <div className="dev-list">
                {activeProjects.map((project) => <TaskRow key={project.id} project={project} onOpen={() => openProject(project.id)} />)}
              </div>
            </section>}
            {completedProjects.length > 0 && <section className="dev-group" aria-labelledby="dev-completed-title">
              <header className="dev-group-head">
                <h2 id="dev-completed-title">{LABELS.completed}</h2>
                <span>{completedProjects.length}</span>
              </header>
              <div className="dev-list">
                {completedProjects.map((project) => <TaskRow key={project.id} project={project} onOpen={() => openProject(project.id)} />)}
              </div>
            </section>}
          </>}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<DevelopmentApp />)
