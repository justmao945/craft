import { Download, GitFork, LoaderCircle, RefreshCw, Search, SlidersHorizontal } from 'lucide-react'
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

/** The drawer beside the chat: installed Gifts, installable repository works and model settings.
 *  It stays mounted; the app's swipe moves it and the chat as one plane. */
export function Drawer({ drawerRef, inert, query, rows, repositoryRows, repositoryState, showSearch, onQuery, onRetryRepository, onOpenGitHub, onOpenSettings, modelLabel, emptyLabel, t }: {
  drawerRef: RefObject<HTMLElement | null>
  /** Closed and at rest: nothing in it takes focus. */
  inert: boolean
  query: string
  rows: DrawerRow[]
  repositoryRows: DrawerRepositoryRow[]
  repositoryState: RepositoryState
  showSearch: boolean
  onQuery: (query: string) => void
  onRetryRepository: () => void
  onOpenGitHub: () => void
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
    <section className="drawer-repository" aria-label={t('drawer.repository')}>
      <h2 className="drawer-label">{t('drawer.repository')}<span>{repositoryState === 'ready' ? repositoryRows.length : ''}</span></h2>
      <div className="drawer-repository-list">
        {repositoryRows.map(({ id, icon: Icon, tone, name, description, installing, disabled, onInstall }) => <button key={id} className="drawer-row repository-row" aria-label={`${t('drawer.install')} ${name}`} disabled={disabled} onClick={onInstall}>
          <span className={`drawer-icon tone-${tone}`}><Icon size={21} /></span>
          <span className="drawer-row-copy"><strong>{name}</strong><small>{installing ? t('drawer.installing') : description}</small></span>
          {installing ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />}
        </button>)}
        {repositoryState === 'loading' && <p className="drawer-repository-state"><LoaderCircle className="spin" size={14} />{t('drawer.repositoryLoading')}</p>}
        {repositoryState === 'error' && <button className="drawer-repository-state" onClick={onRetryRepository}>{t('drawer.repositoryRetry')}<RefreshCw size={14} /></button>}
        {repositoryState === 'ready' && repositoryRows.length === 0 && <p className="drawer-repository-state">{t('drawer.repositoryEmpty')}</p>}
      </div>
    </section>
    <div className="drawer-footer">
      <WorkRow icon={GitFork} tone="mint" name={t('github.title')} status={<StatusLine text={t('github.drawerStatus')} />} onOpen={onOpenGitHub} />
      <WorkRow icon={SlidersHorizontal} tone="accent" name={t('profile.model')} status={<StatusLine text={modelLabel} />} onOpen={onOpenSettings} />
    </div>
  </aside>
}
