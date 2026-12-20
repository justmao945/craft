import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { development } from '@craft/sdk'
import type { DevelopmentProject, DevelopmentSnapshot } from '@craft/sdk'
import './styles.css'

const zh = navigator.language.toLowerCase().startsWith('zh')
const LABELS = {
  title: zh ? '开发' : 'Development',
  empty: zh ? '没有进行中的开发任务' : 'No active development tasks',
  emptyHint: zh ? '让开物创建一个应用，Todo 和最新进度会显示在这里。' : 'Ask Kaiwu to build an App; its todos and latest progress will appear here.',
  todos: zh ? 'Todo' : 'Todo',
  noTodos: zh ? '等待任务计划' : 'Waiting for a task plan',
  running: zh ? '进行中' : 'Running',
  queued: zh ? '排队中' : 'Queued',
  idle: zh ? '已暂停' : 'Idle',
  unavailable: zh ? '暂时无法读取开发状态' : 'Development status is temporarily unavailable',
  back: zh ? '返回' : 'Back',
  detail: zh ? '任务详情' : 'Task details',
}

function stateLabel(project: DevelopmentProject): string {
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

function ProjectCard({ project, now }: { project: DevelopmentProject; now: number }) {
  const done = project.todos.filter((item) => item.status === 'completed').length
  const action = project.latestAction || (project.state === 'running' ? LABELS.running : '')
  return <article className={`dev-card ${project.state}`} data-testid={`development-project-${project.id}`}>
    <header className="dev-card-head">
      <strong>{project.name}</strong>
      <span className={`dev-state ${project.state}`}><i />{stateLabel(project)}</span>
    </header>

    <section className="dev-section">
      <h2>{LABELS.todos}{project.todos.length > 0 && <span>{done}/{project.todos.length}</span>}</h2>
      {project.todos.length === 0 ? <p className="dev-muted">{LABELS.noTodos}</p> : <ul className="dev-todos">
        {project.todos.map((item) => <li className={item.status} key={item.id}>
          <span className="dev-todo-mark" aria-hidden="true">{item.status === 'completed' ? <svg viewBox="0 0 16 16"><path d="m3.5 8 3 3 6-6" /></svg> : <i />}</span>
          <span>{item.content}</span>
        </li>)}
      </ul>}
    </section>

    {(action || project.output) && <section className="dev-section dev-activity">
      <div className="dev-activity-head">
        <span className={`dev-action ${project.state === 'running' ? 'running' : ''}`}>{action}</span>
        {project.state === 'running' && project.startedAt > 0 && <time className="dev-timer">{formatElapsed(now - project.startedAt)}</time>}
      </div>
      {project.output && <pre className="dev-output">{project.output}</pre>}
    </section>}
  </article>
}

function TaskRow({ project, now, onOpen }: { project: DevelopmentProject; now: number; onOpen: () => void }) {
  const done = project.todos.filter((item) => item.status === 'completed').length
  const action = project.latestAction || (project.state === 'running' ? LABELS.running : '')
  const meta = [project.todos.length > 0 ? `${done}/${project.todos.length}` : '', action].filter(Boolean).join(' · ')
  const elapsed = project.state === 'running' && project.startedAt > 0 ? formatElapsed(now - project.startedAt) : ''
  return <button type="button" className={`dev-task ${project.state}`} data-testid={`development-task-${project.id}`} onClick={onOpen}>
    <div className="dev-task-body">
      <div className="dev-task-title">
        <strong>{project.name}</strong>
        <span className={`dev-state ${project.state}`}><i />{stateLabel(project)}</span>
      </div>
      {(meta || elapsed) && <div className="dev-task-meta">
        {meta && <span>{meta}</span>}
        {elapsed && <time>{elapsed}</time>}
      </div>}
    </div>
    <svg className="dev-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5" /></svg>
  </button>
}

function DevelopmentApp() {
  const [snapshot, setSnapshot] = useState<DevelopmentSnapshot>({ projects: [] })
  const [now, setNow] = useState(() => Date.now())
  const [failed, setFailed] = useState(false)
  const [selectedId, setSelectedId] = useState<string>()
  const selected = selectedId ? snapshot.projects.find((project) => project.id === selectedId) : undefined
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
      <h1>{selected ? LABELS.detail : LABELS.title}</h1>
    </header>
    <div className="dev-scroll">
      {failed && <p className="dev-error">{LABELS.unavailable}</p>}
      {selected ? <ProjectCard project={selected} now={now} /> : snapshot.projects.length === 0 ? <section className="dev-empty">
        <span className="dev-empty-mark"><i /><i /><i /></span>
        <strong>{LABELS.empty}</strong>
        <p>{LABELS.emptyHint}</p>
      </section> : snapshot.projects.map((project) => <TaskRow project={project} now={now} onOpen={() => setSelectedId(project.id)} key={project.id} />)}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<DevelopmentApp />)
