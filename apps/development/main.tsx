import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { development } from '@craft/sdk'
import type { DevelopmentProject, DevelopmentSnapshot } from '@craft/sdk'
import './styles.css'

const zh = navigator.language.toLowerCase().startsWith('zh')
const LABELS = {
  title: zh ? '开发' : 'Development',
  empty: zh ? '没有进行中的开发任务' : 'No active development tasks',
  emptyHint: zh ? '让开物创建一个应用，Todo 和最新进度会显示在这里。' : 'Ask Kaiwu Craft to build an App; its todos and latest progress will appear here.',
  todos: zh ? 'Todo' : 'Todo',
  noTodos: zh ? '等待任务计划' : 'Waiting for a task plan',
  noTodosDone: zh ? '没有任务计划记录' : 'No task plan recorded',
  running: zh ? '进行中' : 'Running',
  queued: zh ? '排队中' : 'Queued',
  idle: zh ? '已暂停' : 'Idle',
  completed: zh ? '已完成' : 'Completed',
  inProgress: zh ? '开发中' : 'In progress',
  unavailable: zh ? '暂时无法读取开发状态' : 'Development status is temporarily unavailable',
  back: zh ? '返回' : 'Back',
  waitingOutput: zh ? '等待模型输出…' : 'Waiting for model output…',
  taskRecords: zh ? '任务记录' : 'Task history',
  cacheHit: zh ? '缓存命中' : 'Cache hit',
  cost: zh ? '花费' : 'Cost',
  requests: zh ? '次请求' : 'requests',
  runningTask: zh ? '进行中' : 'Running',
  costNote: zh ? '按供应商官方标价估算' : 'Estimated with provider list prices',
}

function stateLabel(project: DevelopmentProject): string {
  if (project.completed) return LABELS.completed
  if (project.state === 'running') return LABELS.running
  if (project.state === 'queued') return `${LABELS.queued}${project.queued ? ` · ${project.queued}` : ''}`
  return LABELS.idle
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
  return new Date(time).toLocaleString(zh ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function ProjectDetail({ project, now }: { project: DevelopmentProject; now: number }) {
  const done = project.todos.filter((item) => item.status === 'completed').length
  const action = project.completed ? '' : project.latestAction || (project.state === 'running' ? LABELS.running : '')
  const elapsed = project.state === 'running' && project.startedAt > 0 ? formatElapsed(now - project.startedAt) : ''
  const showActivity = !!(action || elapsed || project.output || project.state === 'running')
  const stateClass = project.completed ? 'completed' : project.state
  const history = project.taskHistory ?? []
  return <div className="dev-detail" data-testid={`development-project-${project.id}`}>
    <header className="dev-detail-head">
      <span className={`dev-state ${stateClass}`}><i />{stateLabel(project)}</span>
    </header>

    <section className="dev-section dev-detail-todos">
      <h2>{LABELS.todos}{project.todos.length > 0 && <span>{done}/{project.todos.length}</span>}</h2>
      {project.todos.length === 0 ? <p className="dev-muted">{project.completed ? LABELS.noTodosDone : LABELS.noTodos}</p> : <ul className="dev-todos">
        {project.todos.map((item) => <li className={item.status} key={item.id}>
          <span className="dev-todo-mark" aria-hidden="true">{item.status === 'completed' ? <svg viewBox="0 0 16 16"><path d="m3.5 8 3 3 6-6" /></svg> : <i />}</span>
          <span>{item.content}</span>
        </li>)}
      </ul>}
    </section>

    {history.length > 0 && <section className="dev-section dev-usage" data-testid="development-task-usage">
      <h2>{LABELS.taskRecords}<span>{history.length}</span></h2>
      <ul className="dev-usage-list">
        {history.slice(0, 12).map((record, index) => <li key={record.id ?? `${record.startedAt}-${index}`}>
          <div className="dev-usage-head">
            <span>{record.finishedAt ? formatTaskTime(record.startedAt) : LABELS.runningTask}</span>
            <strong>{formatMoney(record.cost, record.currency)}</strong>
          </div>
          <div className="dev-usage-meta">
            <span>{LABELS.cacheHit} {Math.round(record.cacheRate)}%</span>
            <span>{record.requests} {LABELS.requests}</span>
            <span>{formatTokens(record.input)} / {formatTokens(record.output)} tokens</span>
          </div>
        </li>)}
      </ul>
      <p className="dev-usage-note">{LABELS.costNote}</p>
    </section>}

    {showActivity && <section className="dev-activity">
      {(action || elapsed) && <div className="dev-activity-head">
        <span className={`dev-action ${project.state === 'running' ? 'running' : ''}`}>{action}</span>
        {elapsed && <time className="dev-timer">{elapsed}</time>}
      </div>}
      <pre className={`dev-output${project.output ? '' : ' empty'}`}>{project.output || LABELS.waitingOutput}</pre>
    </section>}
  </div>
}

function toneOf(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) | 0
  return Math.abs(hash) % 5
}

function TaskRow({ project, now, onOpen }: { project: DevelopmentProject; now: number; onOpen: () => void }) {
  const total = project.todos.length
  const done = project.todos.filter((item) => item.status === 'completed').length
  const percent = total > 0 ? Math.round(done / total * 100) : 0
  const focus = project.completed ? undefined : project.todos.find((item) => item.status === 'in_progress') ?? project.todos.find((item) => item.status === 'pending')
  const action = project.completed ? '' : project.latestAction || (project.state === 'running' ? LABELS.running : total === 0 ? LABELS.noTodos : '')
  const elapsed = project.state === 'running' && project.startedAt > 0 ? formatElapsed(now - project.startedAt) : ''
  const initial = Array.from(project.name.trim())[0] || '?'
  const iconSrc = project.icon ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(project.icon.svg)}` : undefined
  const stateClass = project.completed ? 'completed' : project.state
  return <button type="button" className={`dev-task ${stateClass}`} data-testid={`development-task-${project.id}`} onClick={onOpen}>
    <span className={`dev-task-icon ${project.icon ? 'custom' : `tone-${toneOf(project.id)}`}`} style={project.icon ? { background: project.icon.background } : undefined} aria-hidden="true">
      {iconSrc ? <img src={iconSrc} alt="" draggable={false} /> : <span>{initial}</span>}
    </span>
    <div className="dev-task-body">
      <div className="dev-task-title">
        <strong>{project.name}</strong>
        <span className={`dev-state ${stateClass}`}><i />{stateLabel(project)}</span>
      </div>
      {(action || elapsed) && <div className="dev-task-action">
        {action && <span>{action}</span>}
        {elapsed && <time>{elapsed}</time>}
      </div>}
      {total > 0 && <div className="dev-task-progress">
        <span className="dev-task-bar"><i className={done === total ? 'complete' : ''} style={{ width: `${percent}%` }} /></span>
        <span>{done}/{total}</span>
      </div>}
      {project.taskUsage && <div className="dev-task-usage">
        <span>{LABELS.cacheHit} <b>{Math.round(project.taskUsage.cacheRate)}%</b></span>
        <span>{LABELS.cost} <b>{formatMoney(project.taskUsage.cost, project.taskUsage.currency)}</b></span>
      </div>}
      {focus && <p className={`dev-task-todo ${focus.status}`}><b>{LABELS.todos}</b><span>{focus.content}</span></p>}
    </div>
    <svg className="dev-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5" /></svg>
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
  const [selectedId, setSelectedId] = useState<string | undefined>(() => development.initialTaskId)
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
    load()
    const timer = window.setInterval(load, 750)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  useEffect(() => {
    window.craftSystemBack = () => {
      if (!selectedId) return false
      setSelectedId(undefined)
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [selectedId])

  return <main className="dev-root">
    <header className="dev-nav">
      {selected && <button type="button" className="dev-back" aria-label={LABELS.back} onClick={() => setSelectedId(undefined)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4.5-5.5 5.5 5.5 5.5" /></svg>
      </button>}
      <h1>{selected ? selected.name : LABELS.title}</h1>
    </header>
    <div className="dev-scroll">
      {failed && <p className="dev-error">{LABELS.unavailable}</p>}
      {selected ? <ProjectDetail project={selected} now={now} /> : snapshot.projects.length === 0 ? <section className="dev-empty">
        <span className="dev-empty-mark"><i /><i /><i /></span>
        <strong>{LABELS.empty}</strong>
        <p>{LABELS.emptyHint}</p>
      </section> : <>
        {activeProjects.length > 0 && <section className="dev-group" aria-label={LABELS.inProgress}>
          <h2>{LABELS.inProgress}</h2>
          {activeProjects.map((project) => <TaskRow project={project} now={now} onOpen={() => setSelectedId(project.id)} key={project.id} />)}
        </section>}
        {completedProjects.length > 0 && <section className="dev-group" aria-label={LABELS.completed}>
          <h2>{LABELS.completed}</h2>
          {completedProjects.map((project) => <TaskRow project={project} now={now} onOpen={() => setSelectedId(project.id)} key={project.id} />)}
        </section>}
      </>}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<DevelopmentApp />)
