import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { development } from '@craft/sdk'
import type { DevelopmentProject, DevelopmentSnapshot } from '@craft/sdk'
import { LABELS, ZH } from './labels'
import { progressOf, stateClass } from './metrics'
import { ProjectDetail, ProjectStatusPill, SubagentsView } from './detail'
import { ProjectIcon } from './ProjectIcon'
import { BackIcon, CheckIcon, ChevronIcon, SparkleIcon } from './icons'
import { backRoute, LIST_ROUTE, routeProject, type DevelopmentRoute } from './view'
import './base.css'
import './styles.css'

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
  return <button type="button" className={`dev-task ${stateClass(project)}`} data-testid={`development-task-${project.id}`} onClick={onOpen}>
    <ProjectIcon project={project} />
    <span className="dev-task-body">
      <span className="dev-task-head">
        <strong className="dev-task-name">{project.name}</strong>
        <ProjectStatusPill project={project} />
      </span>
    </span>
    <ChevronIcon className="dev-chevron" />
  </button>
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
  const [route, setRoute] = useState<DevelopmentRoute>(() => development.initialTaskId
    ? { view: 'detail', projectId: development.initialTaskId }
    : LIST_ROUTE)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listScroll = useRef(0)
  const detailScroll = useRef(0)
  const lastSnapshot = useRef<string | undefined>(undefined)
  const selected = routeProject(route, snapshot.projects)
  const activeRoute = route.view !== 'list' && !selected ? LIST_ROUTE : route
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

  // The clock ticks locally once per second only while a running project is visible; snapshots
  // still refresh rates and state without re-rendering on every frame.
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [selected?.id, running])

  useEffect(() => {
    window.craftSystemBack = () => {
      const next = backRoute(activeRoute)
      if (!next) return false
      setRoute(next)
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [activeRoute])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (activeRoute.view === 'list') el.scrollTop = listScroll.current
    else if (activeRoute.view === 'detail') el.scrollTop = detailScroll.current
    else el.scrollTop = 0
  }, [activeRoute])

  const openProject = (id: string) => {
    listScroll.current = scrollRef.current?.scrollTop ?? 0
    detailScroll.current = 0
    setRoute({ view: 'detail', projectId: id })
  }

  const openSubagents = () => {
    if (!selected) return
    detailScroll.current = scrollRef.current?.scrollTop ?? 0
    setRoute({ view: 'subagents', projectId: selected.id })
  }

  return <main className="dev-root">
    <header className="dev-nav">
      {activeRoute.view !== 'list' && <button
        type="button"
        className="dev-back"
        aria-label={ZH ? '返回' : 'Back'}
        onClick={() => {
          const next = backRoute(activeRoute)
          if (next) setRoute(next)
        }}>
        <BackIcon />
      </button>}
      <h1>{activeRoute.view === 'list' ? LABELS.title : activeRoute.view === 'subagents' ? LABELS.subagents : selected?.name ?? LABELS.title}</h1>
    </header>
    <div className="dev-scroll" ref={scrollRef}>
      {failed && <p className="dev-notice" role="status">{LABELS.unavailable}</p>}
      {activeRoute.view === 'detail' && selected
        ? <ProjectDetail key={selected.id} project={selected} now={now} onOpenSubagents={openSubagents} />
        : activeRoute.view === 'subagents' && selected
          ? <SubagentsView project={selected} now={now} />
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
