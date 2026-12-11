import { ChevronRight, ListTodo, LoaderCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { RefObject } from 'react'
import { currentTask } from '../giftPresentation'
import type { GiftState } from '../giftPresentation'
import type { Translator } from '../i18n'
import type { TodoItem } from '../types'
import './drawers.css'

export interface DevelopmentRow {
  id: string
  icon: LucideIcon
  tone: string
  name: string
  status: { state: GiftState; text: string; detail: string }
  working?: { text: string; waiting: boolean }
  todos: TodoItem[]
}

/** Development work lives separately from runnable apps: one calm list of live state, plan
 *  progress and the next task. A row opens the existing full task plan and conversation page. */
export function DevelopmentDrawer({ drawerRef, inert, rows, running, onOpen, t }: {
  drawerRef: RefObject<HTMLElement | null>
  inert: boolean
  rows: DevelopmentRow[]
  running: number
  onOpen: (id: string) => void
  t: Translator
}) {
  return <aside ref={drawerRef} className="drawer tasks-drawer" role="dialog" aria-modal="true" aria-label={t('tasks.title')} inert={inert}>
    <header className="drawer-heading tasks-heading">
      <span className="tasks-heading-icon"><ListTodo size={19} /></span>
      <strong>{t('tasks.title')}</strong>
      <span>{rows.length}</span>
    </header>
    <p className="tasks-summary">{running ? t('tasks.running', { count: running }) : t('tasks.quiet')}</p>
    <div className="task-list">
      {rows.map(({ id, icon: Icon, tone, name, status, working, todos }) => {
        const done = todos.filter((item) => item.status === 'completed').length
        const current = currentTask(todos)
        const percent = todos.length ? Math.round(done / todos.length * 100) : 0
        return <button className={`task-row${working ? ' active' : ''}`} key={id} onClick={() => onOpen(id)}>
          <span className={`task-icon tone-${tone}`}><Icon size={21} strokeWidth={1.8} /></span>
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
        <span><ListTodo size={25} strokeWidth={1.6} /></span>
        <strong>{t('tasks.empty')}</strong>
        <p>{t('tasks.emptyHint')}</p>
      </div>}
    </div>
    <p className="tasks-hint">{t('tasks.openHint')}</p>
  </aside>
}
