import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { development } from '@craft/sdk'
import type { DevelopmentProject, DevelopmentSnapshot, DevelopmentTaskUsage } from '@craft/sdk'
import './base.css'
import './styles.css'

const ZH = navigator.language.toLowerCase().startsWith('zh')
const RECORD_PREVIEW = 2

const LABELS = {
  title: ZH ? '开发' : 'Development',
  overview: ZH ? '开发总览' : 'Overview',
  active: ZH ? '进行中' : 'Active',
  completed: ZH ? '已完成' : 'Completed',
  queued: ZH ? '排队中' : 'Queued',
  idle: ZH ? '已暂停' : 'Paused',
  running: ZH ? '进行中' : 'Running',
  allDone: ZH ? '全部已完成' : 'All caught up',
  todo: 'Todo',
  noTodos: ZH ? '等待任务计划' : 'Waiting for a task plan',
  noTodosDone: ZH ? '没有任务计划记录' : 'No task plan recorded',
  empty: ZH ? '还没有开发任务' : 'No development tasks yet',
  emptyHint: ZH ? '让开物创建一个应用，Todo 和最新进度会显示在这里。' : 'Ask Kaiwu Craft to build an App; its todos and latest progress will appear here.',
  unavailable: ZH ? '暂时无法读取开发状态' : 'Development status is temporarily unavailable',
  taskOutput: ZH ? '任务输出' : 'Task output',
  thinking: ZH ? '正在思考…' : 'Thinking…',
  waitingOutput: ZH ? '等待模型输出…' : 'Waiting for model output…',
  live: ZH ? '实时' : 'Live',
  taskRecords: ZH ? '任务记录' : 'Task history',
  runningTask: ZH ? '进行中' : 'Running',
  cacheHit: ZH ? '缓存命中' : 'Cache hit',
  cacheShort: ZH ? '缓存' : 'Cache',
  cost: ZH ? '花费' : 'Cost',
  latestCost: ZH ? '最近花费' : 'Latest cost',
  rate: ZH ? '速率' : 'Speed',
  requests: ZH ? '请求' : 'Requests',
  tokens: 'Tokens',
  costNote: ZH ? '按供应商官方标价估算' : 'Estimated with provider list prices',
  showMore: (count: number) => ZH ? `展开其余 ${count} 条` : `Show ${count} more`,
  showLess: ZH ? '收起' : 'Show less',
}

function stateLabel(project: DevelopmentProject): string {
  if (project.completed) return LABELS.completed
  if (project.state === 'running') return LABELS.running
  if (project.state === 'queued') return project.queued ? `${LABELS.queued} · ${project.queued}` : LABELS.queued
  return LABELS.idle
}

function stateClass(project: DevelopmentProject): string {
  return project.completed ? 'completed' : project.state
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')
  const rest = String(seconds % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`
}

function formatMoney(cost: number, currency?: 'CNY' | 'USD'): string {
  const symbol = currency === 'USD' ? '$' : '¥'
  if (!Number.isFinite(cost) || cost <= 0) return `${symbol}0`
  if (cost >= 1) return `${symbol}${(Math.round(cost * 100) / 100).toFixed(2)}`
  if (cost >= 0.01) return `${symbol}${(Math.round(cost * 1000) / 1000).toFixed(3)}`
  return `${symbol}${(Math.round(cost * 10000) / 10000).toFixed(4)}`
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(count >= 100_000 ? 0 : 1)}k`
  return String(Math.round(count))
}

function formatTaskTime(time: number): string {
  return new Date(time).toLocaleString(ZH ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function outputRate(usage: DevelopmentTaskUsage | undefined, now: number): number {
  if (!usage) return 0
  const seconds = ((usage.finishedAt ?? now) - usage.startedAt) / 1000
  return seconds > 0 ? Math.max(0, usage.output) / seconds : 0
}

function formatRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0.0'
  if (rate >= 1000) return `${(rate / 1000).toFixed(1)}k`
  return rate >= 100 ? String(Math.round(rate)) : rate.toFixed(1)
}

function toneOf(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) | 0
  return Math.abs(hash) % 5
}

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
  const activeCount = projects.filter((project) => !project.completed).length
  const completedCount = projects.length - activeCount
  const todos = projects.flatMap((project) => project.todos)
  const total = todos.length
  const done = todos.filter((item) => item.status === 'completed').length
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

function TaskRow({ project, now, onOpen }: { project: DevelopmentProject; now: number; onOpen: () => void }) {
  const total = project.todos.length
  const done = project.todos.filter((item) => item.status === 'completed').length
  const percent = total > 0 ? Math.round(done / total * 100) : 0
  const focus = project.completed
    ? undefined
    : project.todos.find((item) => item.status === 'in_progress') ?? project.todos.find((item) => item.status === 'pending')
  const action = project.completed
    ? ''
    : project.latestAction || (project.state === 'running' ? LABELS.running : total === 0 ? LABELS.noTodos : '')
  const elapsed = project.state === 'running' && project.startedAt > 0 ? formatElapsed(now - project.startedAt) : ''
  const usage = project.taskUsage
  const cls = stateClass(project)
  return <button type="button" className={`dev-task ${cls}`} data-testid={`development-task-${project.id}`} onClick={onOpen}>
    <ProjectIcon project={project} />
    <span className="dev-task-body">
      <span className="dev-task-head">
        <strong className="dev-task-name">{project.name}</strong>
        <StatusPill project={project} />
      </span>
      {(action || elapsed) && <span className="dev-task-action">
        {action && <span className="dev-action-text">{action}</span>}
        {elapsed && <span className="dev-timer">{elapsed}</span>}
      </span>}
      {total > 0 && <span className="dev-task-progress">
        <span className="dev-bar" aria-hidden="true"><i className={done === total ? 'complete' : ''} style={{ width: `${percent}%` }} /></span>
        <span className="dev-task-count">{done}/{total}</span>
      </span>}
      {focus && <span className={`dev-task-todo ${focus.status}`}>
        <span className="dev-todo-mark" aria-hidden="true">{focus.status === 'in_progress' && <i />}</span>
        <span className="dev-todo-label">{LABELS.todo}</span>
        <span className="dev-todo-text">{focus.content}</span>
      </span>}
      {usage && <span className="dev-task-usage">
        <span className="dev-chip"><em>{LABELS.cacheHit}</em><b>{Math.round(usage.cacheRate)}%</b></span>
        <span className="dev-chip"><em>{LABELS.cost}</em><b>{formatMoney(usage.cost, usage.currency)}</b></span>
      </span>}
    </span>
    <ChevronIcon className="dev-chevron" />
  </button>
}

function ProjectDetail({ project, now }: { project: DevelopmentProject; now: number }) {
  const [showAll, setShowAll] = useState(false)
  const total = project.todos.length
  const done = project.todos.filter((item) => item.status === 'completed').length
  const percent = total > 0 ? Math.round(done / total * 100) : 0
  const action = project.completed ? '' : project.latestAction || (project.state === 'running' ? LABELS.running : '')
  const elapsed = project.state === 'running' && project.startedAt > 0 ? formatElapsed(now - project.startedAt) : ''
  const history = project.taskHistory ?? []
  const visible = showAll ? history : history.slice(0, RECORD_PREVIEW)
  const usage = project.taskUsage
  const cls = stateClass(project)
  const showOutput = !!project.output || project.state === 'running'
  const outputTitle = project.completed
    ? LABELS.taskOutput
    : project.state === 'running'
      ? project.latestAction || LABELS.thinking
      : stateLabel(project)
  return <div className="dev-detail" data-testid={`development-project-${project.id}`}>
    <section className={`dev-hero ${cls}`}>
      <div className="dev-hero-head">
        <ProjectIcon project={project} large />
        <div className="dev-hero-copy">
          <div className="dev-hero-title">
            <h2>{project.name}</h2>
            <StatusPill project={project} />
          </div>
          {(action || elapsed) && <div className="dev-hero-activity">
            {action && <span className={`dev-action-text${project.state === 'running' ? ' running' : ''}`}>{action}</span>}
            {elapsed && <span className="dev-timer">{elapsed}</span>}
          </div>}
        </div>
      </div>
      {total > 0 && <div className="dev-hero-progress">
        <div className="dev-hero-progress-head"><span>{LABELS.todo}</span><b>{done}/{total}</b></div>
        <div className="dev-bar" aria-hidden="true"><i className={done === total ? 'complete' : ''} style={{ width: `${percent}%` }} /></div>
      </div>}
      {usage && <div className="dev-hero-stats">
        <span><em>{LABELS.cacheHit}</em><b>{Math.round(usage.cacheRate)}%</b></span>
        <span><em>{LABELS.latestCost}</em><b>{formatMoney(usage.cost, usage.currency)}</b></span>
        <span><em>{LABELS.rate}</em><b>{formatRate(outputRate(usage, now))} toks/s</b></span>
      </div>}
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

    {showOutput && <section className="dev-panel dev-output-panel">
      <header className="dev-panel-head">
        <h2>{outputTitle}</h2>
        {project.state === 'running' && <span className="dev-live"><i aria-hidden="true" />{LABELS.live}</span>}
      </header>
      <div className={`dev-output-box${project.output ? '' : ' empty'}`}>
        <div className="dev-output-window">
          <pre className="dev-output">{project.output || LABELS.waitingOutput}</pre>
        </div>
      </div>
    </section>}

    {history.length > 0 && <section className="dev-panel" data-testid="development-task-usage">
      <header className="dev-panel-head">
        <h2>{LABELS.taskRecords}</h2>
        <span className="dev-badge">{history.length}</span>
      </header>
      <ul className="dev-records">
        {visible.map((record, index) => <li className={record.finishedAt ? '' : 'live'} key={record.id ?? `${record.startedAt}-${index}`}>
          <div className="dev-record-head">
            <span className="dev-record-time">
              {record.finishedAt ? <time>{formatTaskTime(record.startedAt)}</time> : <><i aria-hidden="true" />{LABELS.runningTask}</>}
            </span>
            <strong>{formatMoney(record.cost, record.currency)}</strong>
          </div>
          <div className="dev-record-grid">
            <span><em>{LABELS.cacheShort}</em><b>{Math.round(record.cacheRate)}%</b></span>
            <span><em>{LABELS.requests}</em><b>{record.requests}</b></span>
            <span><em>{LABELS.tokens}</em><b>{formatTokens(record.input)} / {formatTokens(record.output)}</b></span>
          </div>
        </li>)}
      </ul>
      {history.length > RECORD_PREVIEW && <button type="button" className="dev-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
        {showAll ? LABELS.showLess : LABELS.showMore(history.length - RECORD_PREVIEW)}
        <ChevronIcon className={showAll ? 'dev-more-chevron flip' : 'dev-more-chevron'} />
      </button>}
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
  const selected = selectedId ? snapshot.projects.find((project) => project.id === selectedId) : undefined
  const activeProjects = snapshot.projects.filter((project) => !project.completed)
  const completedProjects = snapshot.projects.filter((project) => project.completed)

  useEffect(() => {
    let active = true
    const load = () => {
      if (document.hidden) return
      try {
        const next = development.snapshot()
        if (!active) return
        setSnapshot(next)
        setNow(Date.now())
        setFailed(false)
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
                {activeProjects.map((project) => <TaskRow key={project.id} project={project} now={now} onOpen={() => openProject(project.id)} />)}
              </div>
            </section>}
            {completedProjects.length > 0 && <section className="dev-group" aria-labelledby="dev-completed-title">
              <header className="dev-group-head">
                <h2 id="dev-completed-title">{LABELS.completed}</h2>
                <span>{completedProjects.length}</span>
              </header>
              <div className="dev-list">
                {completedProjects.map((project) => <TaskRow key={project.id} project={project} now={now} onOpen={() => openProject(project.id)} />)}
              </div>
            </section>}
          </>}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<DevelopmentApp />)
