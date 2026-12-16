import { ChevronRight, ListTodo, LoaderCircle } from 'lucide-react'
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
  return <aside ref={drawerRef} className={`drawer tasks-drawer${session ? ' has-session' : ''}`} aria-label={t('tasks.title')} inert={inert}>
    {session ?? <div className="task-list">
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
        <ListTodo size={25} strokeWidth={1.6} />
        <strong>{t('tasks.empty')}</strong>
      </div>}
    </div>}
  </aside>
}
