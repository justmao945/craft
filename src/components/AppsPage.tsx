import { useState } from 'react'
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

/** The installed Apps as a standard list page: tap a row to open, uninstall in two taps. */
export function AppsPage({ rows, onBack, t }: { rows: AppsPageRow[]; onBack: () => void; t: Translator }) {
  const [confirming, setConfirming] = useState<string>()
  return <main className="screen page-screen">
    <PageHeader title={t('drawer.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="page-list">
      {rows.map((row) => <div className="list-row" key={row.id}>
        <button className="list-row-main" onClick={() => { setConfirming(undefined); row.onOpen() }}>
          <AppBadge icon={row.icon} tone={row.tone} size={40} />
          <span className="list-row-copy">
            <strong>{row.name}</strong>
            <small>{row.status}{row.detail ? ` · ${row.detail}` : ''}</small>
          </span>
        </button>
        {!row.system && row.onUninstall && (confirming === row.id
          ? <button className="list-row-action danger" onClick={() => { setConfirming(undefined); void row.onUninstall?.() }}>{t('confirm.ok.uninstall')}</button>
          : <button className="list-row-action" onClick={() => setConfirming(row.id)}>{t('app.uninstall')}</button>)}
      </div>)}
      {rows.length === 0 && <p className="list-empty">{t('drawer.empty')}</p>}
    </div>
  </main>
}
