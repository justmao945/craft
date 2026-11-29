import { MessageCircle, Search } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Translator } from '../i18n'
import { CraftMark, WorkRow } from './workBits'

/** A Gift row of the drawer; the app resolves its name, status and live work state. */
export interface DrawerRow {
  id: string
  icon: LucideIcon
  tone: string
  name: string
  status: string
  working?: { text: string; waiting: boolean }
  /** An unfinished Gift: shown, but it cannot be entered by tapping. */
  disabled?: boolean
}

/** The side drawer: the assistant, then every runnable Gift. The assistant is the only development
 *  surface, so an unfinished Gift is disabled and only its management sheet stays reachable. */
export function Drawer({ query, rows, showSearch, onQuery, onOpenGift, onManageGift, onClose, emptyLabel, t }: {
  query: string
  rows: DrawerRow[]
  showSearch: boolean
  onQuery: (query: string) => void
  onOpenGift: (id: string) => void
  onManageGift: (id: string) => void
  onClose: () => void
  emptyLabel: string
  t: Translator
}) {
  return <>
    <button className="drawer-dismiss" aria-label={t('menu.close')} onClick={onClose} />
    <aside className="drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')}>
      <header className="drawer-head"><CraftMark /><strong>Craft</strong></header>
      <button className="drawer-link active" onClick={onClose}><MessageCircle size={20} /><span>{t('workspace.general')}</span></button>
      <p className="drawer-label">{t('drawer.works')}</p>
      {showSearch && <label className="drawer-search"><Search size={17} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>}
      <div className="drawer-works">
        {rows.map(({ id, icon: Icon, tone, name, status, working, disabled }) => <WorkRow key={id} icon={Icon} tone={tone} name={name} status={status} working={working} disabled={disabled}
          onOpen={() => onOpenGift(id)}
          onManage={() => onManageGift(id)} />)}
        {rows.length === 0 && <p className="drawer-empty">{emptyLabel}</p>}
      </div>
    </aside>
  </>
}
