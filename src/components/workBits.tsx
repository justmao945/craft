import { Blocks, LoaderCircle, Play } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export function CraftMark({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  return <span className={`craft-mark ${size}`}><Blocks strokeWidth={2.2} /></span>
}

/** State of a conversation whose agent is still working; `waiting` when only the user can move it on. */
function Working({ text, waiting }: { text: string; waiting: boolean }) {
  return <span className="row-working">{waiting ? <i /> : <LoaderCircle className="spin" size={12} />}{text}</span>
}

/** One Gift in the drawer: a tap runs it (or opens its chat before it has a build); a hold opens
 *  the sheet that manages the installed release and the development project independently. */
export function WorkRow({ icon: Icon, tone, name, status, working, onOpen, onManage }: {
  icon: LucideIcon
  tone: string
  name: string
  status: string
  working?: { text: string; waiting: boolean }
  onOpen: () => void
  onManage?: () => void
}) {
  return <div className="drawer-row"
    onContextMenu={onManage ? (event) => { event.preventDefault(); onManage() } : undefined}>
    <button className="drawer-row-main" onClick={onOpen}>
      <span className={`drawer-icon tone-${tone}`}><Icon size={21} /></span>
      <span className="drawer-row-copy">
        <strong>{name}</strong>
        {working ? <Working {...working} /> : <small>{status}</small>}
      </span>
    </button>
  </div>
}

/** A tile of the composer's plus panel: a work quick access opens (a Gift's newest build, or a Square
 *  work installed on first use), or an action such as attaching an image. `active` lights the tile. */
export type QuickEntry = { key: string; Icon: LucideIcon; tone: string; name: string; run: () => void; active?: boolean }

/** Tiles of one group, four to a row. */
export function QuickGrid({ entries, onPick }: { entries: QuickEntry[]; onPick: () => void }) {
  return <div className="quick-grid">
    {entries.map(({ key, Icon, tone, name, run, active }) => <button className={`quick-item ${active ? 'active' : ''}`} key={key} onClick={() => { onPick(); run() }}>
      <span className={`quick-item-icon tone-${tone}`}><Icon size={24} /></span>
      <span>{name}</span>
    </button>)}
  </div>
}

/** A Gift the home chat opened for the user, kept in the conversation as a card. */
export function WorkCard({ icon: Icon, tone, name, status, onOpen, onChat, openLabel, chatLabel }: {
  icon: LucideIcon
  tone: string
  name: string
  status: string
  onOpen: () => void
  /** Development conversation; absent for an installed Gift whose project was deleted. */
  onChat?: () => void
  openLabel: string
  chatLabel: string
}) {
  return <div className="work-card">
    <span className={`work-card-icon tone-${tone}`}><Icon size={20} /></span>
    <span className="work-card-copy"><strong>{name}</strong><small>{status}</small></span>
    {onChat && <button className="work-card-chat" onClick={onChat}>{chatLabel}</button>}
    <button className="work-card-open" onClick={onOpen}><Play size={12} fill="currentColor" />{openLabel}</button>
  </div>
}
