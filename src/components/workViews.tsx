import { Blocks, Check, ChevronRight, ListTodo, LoaderCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { AppState } from '../app/appPresentation'
import type { AppGlyphIcon } from './AppGlyph'
import type { Translator } from '../shared/i18n'
import type { TodoItem } from '../shared/types'

export function CraftMark({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  return <span className={`craft-mark ${size}`}><Blocks strokeWidth={2.2} /></span>
}

/** State of a conversation whose agent is still working; `waiting` when only the user can move it on. */
function Working({ text, waiting }: { text: string; waiting: boolean }) {
  return <span className="row-working">{waiting ? <i /> : <LoaderCircle className="spin" size={12} />}{text}</span>
}

/** A status under a name: its state word, the date that belongs to it, and a dot in the state's
 *  colour. Without a state, as for the model, only the text. */
export function StatusLine({ state, text, detail }: { state?: AppState; text: string; detail?: string }) {
  return <small className={`app-state${state ? ` state-${state}` : ''}`}>{state && <i />}{text}{detail && <span>· {detail}</span>}</small>
}

/** The persistent task plan with its progress; the chat and an App's progress page share it. */
export function PlanCard({ items, t }: { items: TodoItem[]; t: Translator }) {
  if (!items.length) return null
  return <section className="plan-card" aria-label={t('todo.title')}>
    <header><ListTodo size={16} /><strong>{t('todo.title')}</strong><span>{items.filter((item) => item.status === 'completed').length}/{items.length}</span></header>
    <div>{items.map((item) => <div className={`plan-item ${item.status}`} key={item.id}>
      <span className="plan-state">{item.status === 'completed' ? <Check size={13} /> : item.status === 'in_progress' ? <LoaderCircle className="spin" size={13} /> : <i />}</span>
      <span>{item.content}</span>
    </div>)}</div>
  </section>
}

/** One row of the drawer: an App, or the model settings. An App without a build shows its state and
 *  does nothing when tapped; removal and rollback belong to the assistant's confirmed AI tools. */
export function WorkRow({ icon: Icon, tone, name, status, working, onOpen }: {
  icon: AppGlyphIcon
  tone: string
  name: string
  status: ReactNode
  working?: { text: string; waiting: boolean }
  onOpen?: () => void
}) {
  const body = <>
    <span className={`drawer-icon tone-${tone}`}><Icon size={21} /></span>
    <span className="drawer-row-copy">
      <strong>{name}</strong>
      {working ? <Working {...working} /> : status}
    </span>
    {onOpen && <ChevronRight size={16} />}
  </>
  return onOpen
    ? <button className="drawer-row" onClick={onOpen}>{body}</button>
    : <div className="drawer-row">{body}</div>
}

/** A tile of the composer's plus panel, such as attaching or capturing an image. */
export type ActionEntry = { key: string; Icon: LucideIcon; tone: string; name: string; run: () => void }

/** Action tiles, four to a row. */
export function ActionGrid({ entries, onPick }: { entries: ActionEntry[]; onPick: () => void }) {
  return <div className="action-grid">
    {entries.map(({ key, Icon, tone, name, run }) => <button className="action-item" key={key} onClick={() => { onPick(); run() }}>
      <span className={`action-item-icon tone-${tone}`}><Icon size={24} /></span>
      <span>{name}</span>
    </button>)}
  </div>
}

/** An App the assistant opened or started, kept in the conversation as a card: its state and date,
 *  and what a tap opens, a run or the App's development progress. */
export function WorkCard({ icon: Icon, tone, name, status, working, onOpen }: {
  icon: AppGlyphIcon
  tone: string
  name: string
  status: { state: AppState; text: string; detail: string }
  working?: { text: string; waiting: boolean }
  onOpen?: () => void
}) {
  const body = <>
    <span className={`work-card-icon tone-${tone}`}><Icon size={20} /></span>
    <span className="work-card-copy">
      <strong>{name}</strong>
      {working ? <Working {...working} /> : <StatusLine {...status} />}
    </span>
    {onOpen && <ChevronRight size={16} />}
  </>
  return onOpen
    ? <button className="work-card" onClick={onOpen}>{body}</button>
    : <div className="work-card">{body}</div>
}
