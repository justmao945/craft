import { Download, LoaderCircle, RefreshCw, Search } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { AppIcon } from './AppIcon'
import { AppGlyph } from './AppGlyph'
import { PageBack, PageHeader } from './PageHeader'
import type { Translator } from '../i18n'
import './drawerPages.css'

export interface AppStoreRow {
  id: string
  icon: LucideIcon
  tone: string
  name: string
  description: string
  author: string
  version: string
  installing: boolean
  installed: boolean
  disabled: boolean
  onSelect: () => void
}

export type AppStoreState = 'loading' | 'ready' | 'error'

/** The app store is a searchable, information-dense list, not a second home-screen grid. */
export function AppStore({ rows, state, query, onQuery, onRetry, onClose, t }: {
  rows: AppStoreRow[]
  state: AppStoreState
  query: string
  onQuery: (query: string) => void
  onRetry: () => void
  onClose: () => void
  t: Translator
}) {
  return <section className="app-store-screen" aria-label={t('store.title')}>
    <PageHeader title={t('store.title')} leading={<PageBack label={t('page.back')} onClick={onClose} />}
      trailing={<span className="app-store-count">{rows.length}</span>} />
    <div className="app-store-list">
      <div className="app-store-card">
        {rows.map(({ id, icon: Icon, tone, name, description, author, version, installing, installed, disabled, onSelect }) =>
          <button key={id} className="app-store-row" disabled={disabled} onClick={onSelect}
            aria-label={`${t(installed ? 'match.open' : 'store.install')} ${name}`}>
            <AppIcon tone={tone}><AppGlyph icon={Icon} size={28} /></AppIcon>
            <span className="app-store-copy">
              <span className="app-store-name"><strong>{name}</strong><small>{author} · {version}</small></span>
              <span className="app-store-description">{description}</span>
            </span>
            <span className={`app-store-action${installed ? ' installed' : ''}`}>
              {installing ? <LoaderCircle className="spin" size={14} /> : installed ? null : <Download size={13} />}
              {t(installing ? 'store.installingShort' : installed ? 'match.open' : 'store.install')}
            </span>
          </button>)}
        {state === 'ready' && rows.length === 0 && <p className="drawer-empty">{t(query.trim() ? 'drawer.noResults' : 'store.empty')}</p>}
        {state === 'loading' && <p className="drawer-list-state"><LoaderCircle className="spin" size={14} />{t('store.loading')}</p>}
        {state === 'error' && <button className="drawer-list-state" onClick={onRetry}>{t('store.retry')}<RefreshCw size={14} /></button>}
      </div>
    </div>
    <label className="drawer-search app-store-search"><Search size={16} />
      <input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} />
    </label>
  </section>
}
