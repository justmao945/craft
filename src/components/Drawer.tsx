import { Search, SlidersHorizontal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Translator } from '../i18n'
import { WorkRow } from './workViews'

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

/** The side drawer lists Gifts and model settings. Returning home always returns to the assistant. */
export function Drawer({ query, rows, showSearch, onQuery, onOpenGift, onClose, onOpenSettings, modelLabel, emptyLabel, t }: {
  query: string
  rows: DrawerRow[]
  showSearch: boolean
  onQuery: (query: string) => void
  onOpenGift: (id: string) => void
  onClose: () => void
  onOpenSettings: () => void
  modelLabel: string
  emptyLabel: string
  t: Translator
}) {
  return <>
    <button className="drawer-dismiss" aria-label={t('menu.close')} onClick={onClose} />
    <aside className="drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')}>
      {showSearch && <label className="drawer-search"><Search size={17} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>}
      <div className="drawer-works">
        {rows.map(({ id, icon: Icon, tone, name, status, working, disabled }) => <WorkRow key={id} icon={Icon} tone={tone} name={name} status={status} working={working} disabled={disabled}
          onOpen={() => onOpenGift(id)} />)}
        {rows.length === 0 && <p className="drawer-empty">{emptyLabel}</p>}
      </div>
      <WorkRow icon={SlidersHorizontal} tone="accent" name={t('profile.model')} status={modelLabel} onOpen={onOpenSettings} />
    </aside>
  </>
}
