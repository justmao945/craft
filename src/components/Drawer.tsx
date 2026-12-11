import { Download, LoaderCircle, RefreshCw, Search, Settings } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { RefObject } from 'react'
import type { GiftState } from '../giftPresentation'
import type { Translator } from '../i18n'
import { CraftMark } from './workViews'
import './drawers.css'

/** A Gift tile of the app drawer; the app resolves its name, state and live work state. */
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

/** A desktop-like app grid, not an editing surface: tiles only open Gifts or the fixed Settings app. */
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
  return <aside ref={drawerRef} className="drawer app-drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')} inert={inert}>
    <header className="drawer-heading"><CraftMark size="small" /><strong>{t('drawer.apps')}</strong><span>{rows.length}</span></header>
    <label className="drawer-search"><Search size={16} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>
    <div className="drawer-works">
      <h2 className="drawer-label">{t('drawer.works')}<span>{rows.length}</span></h2>
      <div className="app-grid">
        {rows.map(({ id, icon: Icon, tone, name, status, working, onOpen }) => <button key={id} className="app-tile" disabled={!onOpen}
          aria-label={`${name}, ${working?.text ?? `${status.text} ${status.detail}`}`} title={`${name} · ${working?.text ?? status.text}`} onClick={onOpen}>
          <span className={`app-icon tone-${tone}`}><Icon size={27} strokeWidth={1.8} />
            {working && <span className="app-badge live">{working.waiting ? <i /> : <LoaderCircle className="spin" size={12} />}</span>}
            {!working && status.state !== 'published' && <span className={`app-state-dot state-${status.state}`} />}
          </span>
          <span className="app-name">{name}</span>
        </button>)}
      </div>
      {rows.length === 0 && repositoryRows.length === 0 && repositoryState === 'ready' && <p className="drawer-empty">{emptyLabel}</p>}

      {repositoryRows.length > 0 && <h2 className="drawer-label repository-label">{t('drawer.square')}<span>{repositoryRows.length}</span></h2>}
      <div className="app-grid">
        {repositoryRows.map(({ id, icon: Icon, tone, name, description, installing, disabled, onInstall }) => <button key={id} className="app-tile repository-tile"
          aria-label={`${t('drawer.install')} ${name}`} title={description} disabled={disabled} onClick={onInstall}>
          <span className={`app-icon tone-${tone}`}><Icon size={27} strokeWidth={1.8} />
            <span className="app-badge install">{installing ? <LoaderCircle className="spin" size={12} /> : <Download size={12} />}</span>
          </span>
          <span className="app-name">{name}</span>
        </button>)}
      </div>
      {repositoryState === 'loading' && <p className="drawer-list-state"><LoaderCircle className="spin" size={14} />{t('drawer.repositoryLoading')}</p>}
      {repositoryState === 'error' && <button className="drawer-list-state" onClick={onRetryRepository}>{t('drawer.repositoryRetry')}<RefreshCw size={14} /></button>}
    </div>
    <div className="app-dock">
      <button className="app-tile settings-tile" onClick={onOpenSettings}>
        <span className="app-icon tone-accent"><Settings size={26} strokeWidth={1.8} /></span>
        <span className="app-name">{t('settings.title')}</span>
      </button>
    </div>
  </aside>
}
