import { Search, SlidersHorizontal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { RefObject } from 'react'
import type { GiftState } from '../giftPresentation'
import type { Translator } from '../i18n'
import { StatusLine, WorkRow } from './workViews'

/** A Gift row of the drawer; the app resolves its name, state and live work state. */
export interface DrawerRow {
  id: string
  icon: LucideIcon
  tone: string
  name: string
  status: { state: GiftState; text: string; detail: string }
  working?: { text: string; waiting: boolean }
  /** Tapping runs the Gift; absent while it has no build. */
  onOpen?: () => void
}

/** The drawer beside the chat: the Gifts with their states, and the model settings. It stays
 *  mounted; the app's swipe moves it and the chat as one plane. */
export function Drawer({ drawerRef, inert, query, rows, showSearch, onQuery, onOpenSettings, modelLabel, emptyLabel, t }: {
  drawerRef: RefObject<HTMLElement | null>
  /** Closed and at rest: nothing in it takes focus. */
  inert: boolean
  query: string
  rows: DrawerRow[]
  showSearch: boolean
  onQuery: (query: string) => void
  onOpenSettings: () => void
  modelLabel: string
  emptyLabel: string
  t: Translator
}) {
  return <aside ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')} inert={inert}>
    {showSearch && <label className="drawer-search"><Search size={17} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>}
    <h2 className="drawer-label">{t('drawer.works')}<span>{rows.length}</span></h2>
    <div className="drawer-works">
      {rows.map(({ id, status, ...row }) => <WorkRow key={id} {...row} status={<StatusLine {...status} />} />)}
      {rows.length === 0 && <p className="drawer-empty">{emptyLabel}</p>}
    </div>
    <div className="drawer-footer">
      <WorkRow icon={SlidersHorizontal} tone="accent" name={t('profile.model')} status={<StatusLine text={modelLabel} />} onOpen={onOpenSettings} />
    </div>
  </aside>
}
