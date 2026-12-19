import { useState } from 'react'
import { LayoutGrid, Trash2 } from 'lucide-react'
import { AppBadge } from './AppBadge'
import type { AppBadgeIcon } from './AppBadge'
import { PageBack, PageHeader } from './PageHeader'
import type { Translator } from '../shared/i18n'

export interface AppsPageRow {
  id: string
  icon: AppBadgeIcon
  tone: string
  name: string
  status: string
  detail?: string
  system?: boolean
  onOpen: () => void
  onUninstall?: () => Promise<void>
}

/** The desktop: installed Apps as a two-column card grid, system Apps in a second group. */
export function AppsPage({ rows, onBack, t }: { rows: AppsPageRow[]; onBack: () => void; t: Translator }) {
  const [confirming, setConfirming] = useState<string>()
  const groups = [
    { key: 'installed', title: t('apps.installed'), rows: rows.filter((row) => !row.system) },
    { key: 'system', title: t('app.system'), rows: rows.filter((row) => row.system) },
  ].filter((group) => group.rows.length > 0)
  return <main className="screen page-screen">
    <PageHeader title={t('desktop.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="page-list">
      {rows.length === 0 && <div className="page-empty">
        <span className="page-empty-icon"><LayoutGrid size={26} /></span>
        <p>{t('drawer.empty')}</p>
      </div>}
      {groups.map((group) => <section className="app-group-section" key={group.key}>
        <h2 className="app-group-title">{group.title}</h2>
        <div className="app-grid">
          {group.rows.map((row) => <div className="app-card" key={row.id}>
            <button className="app-card-main" onClick={() => { setConfirming(undefined); row.onOpen() }}>
              <AppBadge icon={row.icon} tone={row.tone} size={46} />
              <span className="app-card-copy">
                <strong>{row.name}</strong>
                <small>{row.status}{row.detail ? ` · ${row.detail}` : ''}</small>
              </span>
            </button>
            {!row.system && row.onUninstall && (confirming === row.id
              ? <button className="app-card-confirm" onClick={() => { setConfirming(undefined); void row.onUninstall?.() }}>{t('confirm.ok.uninstall')}</button>
              : <button className="app-card-remove" aria-label={t('app.uninstall')} onClick={() => setConfirming(row.id)}><Trash2 size={15} /></button>)}
          </div>)}
        </div>
      </section>)}
    </div>
  </main>
}
