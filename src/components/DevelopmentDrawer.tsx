import { ChevronRight, ListTodo, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { currentTask } from '../app/appPresentation'
import type { AppState } from '../app/appPresentation'
import type { AppGlyphIcon } from './AppGlyph'
import type { Translator } from '../shared/i18n'
import type { TodoItem } from '../shared/types'
import { AppIcon } from './AppIcon'
import { AppGlyph } from './AppGlyph'
import './launcher.css'

export interface DevelopmentRow {
  id: string
  icon: AppGlyphIcon
  tone: string
  name: string
  status: { state: AppState; text: string; detail: string }
  working?: { text: string; waiting: boolean }
  todos: TodoItem[]
}

/** Development projects live separately from installed apps. The whole pane is just their live list. */
export function DevelopmentDrawer({ drawerRef, inert, rows, onOpen, session, t }: {
  drawerRef: RefObject<HTMLElement | null>
  inert: boolean
  rows: DevelopmentRow[]
  onOpen: (id: string) => void
  /** Child page owned by this column; it remains mounted when another column is current. */
  session?: ReactNode
  t: Translator
}) {
  const hasSession = session != null
  const [transition, setTransition] = useState<{ open: boolean; retained: ReactNode; closing: boolean }>({
    open: hasSession, retained: session, closing: false,
  })
  // React's adjusted-state pattern keeps the previous child for its exit frame without a ref read
  // or an extra painted frame. The mutable Conversation inside that child stays live.
  if (transition.open !== hasSession) {
    setTransition({ open: hasSession, retained: hasSession ? session : transition.retained, closing: !hasSession })
  }
  useEffect(() => {
    if (!transition.closing) return
    const timer = window.setTimeout(() => {
      setTransition({ open: false, retained: undefined, closing: false })
    }, 320)
    return () => window.clearTimeout(timer)
  }, [transition.closing])
  const closing = !hasSession && transition.closing
  const sessionNode = hasSession ? session : closing ? transition.retained : undefined
  const running = rows.filter((row) => row.working).length
  const list = <div className="tasks-home">
    <header className="tasks-header">
      <h1>{t('tasks.title')}</h1>
      <p><i className={running ? 'live' : ''} />{running ? t('tasks.running', { count: running }) : t('tasks.quiet')}</p>
    </header>
    <div className="task-list">
      {rows.map(({ id, icon: Icon, tone, name, status, working, todos }) => {
        const done = todos.filter((item) => item.status === 'completed').length
        const current = currentTask(todos)
        const percent = todos.length ? Math.round(done / todos.length * 100) : 0
        return <button className={`task-row${working ? ' active' : ''}`} key={id} onClick={() => onOpen(id)}>
          <AppIcon tone={tone}><AppGlyph icon={Icon} size={21} /></AppIcon>
          <span className="task-copy">
            <span className="task-title"><strong>{name}</strong><small>{working ? t('tasks.live') : status.text}</small></span>
            <span className="task-current">
              {working && !working.waiting ? <LoaderCircle className="spin" size={12} /> : <i className={working ? 'waiting' : ''} />}
              <span>{working?.text || current?.content || status.detail || t('tasks.noPlan')}</span>
            </span>
            {todos.length > 0 && <span className="task-progress">
              <span className="task-progress-track"><i style={{ width: `${percent}%` }} /></span>
              <small>{t('tasks.progress', { done, total: todos.length })}</small>
            </span>}
          </span>
          <ChevronRight size={16} />
        </button>
      })}
      {rows.length === 0 && <div className="tasks-empty">
        <span><ListTodo size={26} strokeWidth={1.5} /></span>
        <strong>{t('tasks.empty')}</strong>
        <p>{t('tasks.emptyHint')}</p>
      </div>}
    </div>
  </div>
  return <aside ref={drawerRef} className={`drawer tasks-drawer${sessionNode ? ' has-session' : ''}`} aria-label={t('tasks.title')} inert={inert}>
    <div className="tasks-view">
      {!hasSession && list}
      {sessionNode && <div className={`task-session${closing ? ' closing' : ''}`}>{sessionNode}</div>}
    </div>
  </aside>
}
