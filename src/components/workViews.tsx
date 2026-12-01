import { Blocks, ChevronRight, LoaderCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { GiftState } from '../giftPresentation'

export function CraftMark({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  return <span className={`craft-mark ${size}`}><Blocks strokeWidth={2.2} /></span>
}

/** State of a conversation whose agent is still working; `waiting` when only the user can move it on. */
function Working({ text, waiting }: { text: string; waiting: boolean }) {
  return <span className="row-working">{waiting ? <i /> : <LoaderCircle className="spin" size={12} />}{text}</span>
}

/** A status under a name: its state word, the date that belongs to it, and a dot in the state's
 *  colour. Without a state, as for the model, only the text. */
export function StatusLine({ state, text, detail }: { state?: GiftState; text: string; detail?: string }) {
  return <small className={`gift-state${state ? ` state-${state}` : ''}`}>{state && <i />}{text}{detail && <span>· {detail}</span>}</small>
}

/** One row of the drawer: a Gift, or the model settings. A Gift without a build shows its state and
 *  does nothing when tapped; removal and rollback belong to the assistant's confirmed AI tools. */
export function WorkRow({ icon: Icon, tone, name, status, working, onOpen }: {
  icon: LucideIcon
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

/** A Gift the assistant opened or started, kept in the conversation as a card: its state and date,
 *  and a run when a build exists and the card is tapped. */
export function WorkCard({ icon: Icon, tone, name, status, onOpen }: {
  icon: LucideIcon
  tone: string
  name: string
  status: { state: GiftState; text: string; detail: string }
  onOpen?: () => void
}) {
  const body = <>
    <span className={`work-card-icon tone-${tone}`}><Icon size={20} /></span>
    <span className="work-card-copy"><strong>{name}</strong><StatusLine {...status} /></span>
    {onOpen && <ChevronRight size={16} />}
  </>
  return onOpen
    ? <button className="work-card" onClick={onOpen}>{body}</button>
    : <div className="work-card">{body}</div>
}
