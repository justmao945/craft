import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { development } from '@craft/sdk'
import type { DevelopmentProject, DevelopmentSnapshot } from '@craft/sdk'
import './styles.css'

const zh = navigator.language.toLowerCase().startsWith('zh')
const LABELS = {
  title: zh ? '开发台' : 'Development',
  empty: zh ? '没有进行中的开发任务' : 'No active development tasks',
  emptyHint: zh ? '让 Craft 创建一个应用，Todo 和最新进度会显示在这里。' : 'Ask Craft to build an App; its todos and latest progress will appear here.',
  todos: zh ? 'Todo' : 'Todo',
  noTodos: zh ? '等待任务计划' : 'Waiting for a task plan',
  latestAction: zh ? '当前动作' : 'Latest action',
  output: zh ? '最新输出' : 'Latest output',
  running: zh ? '进行中' : 'Running',
  queued: zh ? '排队中' : 'Queued',
  idle: zh ? '已暂停' : 'Idle',
  unavailable: zh ? '暂时无法读取开发状态' : 'Development status is temporarily unavailable',
}

function stateLabel(project: DevelopmentProject): string {
  if (project.state === 'running') return LABELS.running
  if (project.state === 'queued') return `${LABELS.queued}${project.queued ? ` · ${project.queued}` : ''}`
  return LABELS.idle
}

function ProjectCard({ project }: { project: DevelopmentProject }) {
  const done = project.todos.filter((item) => item.status === 'completed').length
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

    {project.latestAction && <section className="dev-section dev-latest">
      <h2>{LABELS.latestAction}</h2>
      <p>{project.latestAction}</p>
    </section>}

    {project.output && <section className="dev-section">
      <h2>{LABELS.output}</h2>
      <pre className="dev-output">{project.output}</pre>
    </section>}
  </article>
}

function DevelopmentApp() {
  const [snapshot, setSnapshot] = useState<DevelopmentSnapshot>({ projects: [] })
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    const load = () => {
      if (document.hidden) return
      try {
        const next = development.snapshot()
        if (!active) return
        setSnapshot(next)
        setFailed(false)
      } catch {
        if (active) setFailed(true)
      }
    }
    load()
    const timer = window.setInterval(load, 750)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  return <main className="dev-root">
    <header className="dev-nav"><h1>{LABELS.title}</h1></header>
    <div className="dev-scroll">
      {failed && <p className="dev-error">{LABELS.unavailable}</p>}
      {snapshot.projects.length === 0 ? <section className="dev-empty">
        <span className="dev-empty-mark"><i /><i /><i /></span>
        <strong>{LABELS.empty}</strong>
        <p>{LABELS.emptyHint}</p>
      </section> : snapshot.projects.map((project) => <ProjectCard project={project} key={project.id} />)}
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<DevelopmentApp />)
