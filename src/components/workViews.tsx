import { Blocks, LoaderCircle, Play } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export function CraftMark({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  return <span className={`craft-mark ${size}`}><Blocks strokeWidth={2.2} /></span>
}

/** State of a conversation whose agent is still working; `waiting` when only the user can move it on. */
function Working({ text, waiting }: { text: string; waiting: boolean }) {
  return <span className="row-working">{waiting ? <i /> : <LoaderCircle className="spin" size={12} />}{text}</span>
}

/** One Gift in the drawer: tapping runs an available Gift. Removal and rollback belong to the
 *  assistant's confirmed AI tools; an unfinished Gift cannot be opened until it has a build. */
export function WorkRow({ icon: Icon, tone, name, status, working, disabled, onOpen }: {
  icon: LucideIcon
  tone: string
  name: string
  status: string
  working?: { text: string; waiting: boolean }
  disabled?: boolean
  onOpen: () => void
}) {
  return <div className={`drawer-row${disabled ? ' disabled' : ''}`}>
    <button className="drawer-row-main" onClick={onOpen} disabled={disabled}>
      <span className={`drawer-icon tone-${tone}`}><Icon size={21} /></span>
      <span className="drawer-row-copy">
        <strong>{name}</strong>
        {working ? <Working {...working} /> : <small>{status}</small>}
      </span>
    </button>
  </div>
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

/** A Gift the home chat opened for the user, kept in the conversation as a card. */
export function WorkCard({ icon: Icon, tone, name, status, onOpen, openLabel }: {
  icon: LucideIcon
  tone: string
  name: string
  status: string
  onOpen: () => void
  openLabel: string
}) {
  return <div className="work-card">
    <span className={`work-card-icon tone-${tone}`}><Icon size={20} /></span>
    <span className="work-card-copy"><strong>{name}</strong><small>{status}</small></span>
    <button className="work-card-open" onClick={onOpen}><Play size={12} fill="currentColor" />{openLabel}</button>
  </div>
}
