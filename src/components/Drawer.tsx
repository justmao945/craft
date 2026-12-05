import { Download, LoaderCircle, RefreshCw, Search, Settings } from 'lucide-react'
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
  /** Tapping opens the Gift's development progress or runs its build. */
  onOpen?: () => void
}

/** An installable work from the shared gifts repository. */
export interface DrawerRepositoryRow {
  id: string
  icon: LucideIcon
  tone: string
  name: string
  description: string
  installing: boolean
  disabled: boolean
  onInstall: () => void
}

export type RepositoryState = 'loading' | 'ready' | 'error'

/** One searchable Gift list: the user's own and installed Gifts first, repository installs after.
 *  It stays mounted; the app's swipe moves the drawer and chat as one plane. */
export function Drawer({ drawerRef, inert, query, rows, repositoryRows, repositoryState, onQuery, onRetryRepository, onOpenSettings, emptyLabel, t }: {
  drawerRef: RefObject<HTMLElement | null>
  /** Closed and at rest: nothing in it takes focus. */
  inert: boolean
  query: string
  rows: DrawerRow[]
  repositoryRows: DrawerRepositoryRow[]
  repositoryState: RepositoryState
  onQuery: (query: string) => void
  onRetryRepository: () => void
  onOpenSettings: () => void
  emptyLabel: string
  t: Translator
}) {
  return <aside ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')} inert={inert}>
    <label className="drawer-search"><Search size={17} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>
    <h2 className="drawer-label">{t('drawer.works')}<span>{rows.length + repositoryRows.length}</span></h2>
    <div className="drawer-works">
      {rows.map(({ id, status, ...row }) => <WorkRow key={id} {...row} status={<StatusLine {...status} />} />)}
      {repositoryRows.map(({ id, icon: Icon, tone, name, description, installing, disabled, onInstall }) => <button key={id} className="drawer-row repository-row" aria-label={`${t('drawer.install')} ${name}`} disabled={disabled} onClick={onInstall}>
        <span className={`drawer-icon tone-${tone}`}><Icon size={21} /></span>
        <span className="drawer-row-copy"><strong>{name}</strong><small>{installing ? t('drawer.installing') : description}</small></span>
        {installing ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />}
      </button>)}
      {repositoryState === 'loading' && <p className="drawer-list-state"><LoaderCircle className="spin" size={14} />{t('drawer.repositoryLoading')}</p>}
      {repositoryState === 'error' && <button className="drawer-list-state" onClick={onRetryRepository}>{t('drawer.repositoryRetry')}<RefreshCw size={14} /></button>}
      {repositoryState === 'ready' && rows.length === 0 && repositoryRows.length === 0 && <p className="drawer-empty">{emptyLabel}</p>}
    </div>
    <div className="drawer-footer">
      <WorkRow icon={Settings} tone="accent" name={t('settings.title')} status={<StatusLine text={t('settings.drawerStatus')} />} onOpen={onOpenSettings} />
    </div>
  </aside>
}
