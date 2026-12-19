import { useState } from 'react'
import { LayoutGrid, Minus } from 'lucide-react'
import { AppBadge } from './AppBadge'
import type { AppBadgeIcon } from './AppBadge'
import { PageHeader } from './PageHeader'
import type { Translator } from '../shared/i18n'

export interface AppsPageRow {
  id: string
  icon: AppBadgeIcon
  tone: string
  name: string
  system?: boolean
  onOpen: () => void
  onUninstall?: () => Promise<void>
}

/** The desktop: a phone-style home grid of App icons; edit mode removes installed Apps. */
export function AppsPage({ rows, editing, onEditingChange, onBack, t }: {
  rows: AppsPageRow[]
  editing: boolean
  onEditingChange: (editing: boolean) => void
  onBack: () => void
  t: Translator
}) {
  const [confirming, setConfirming] = useState<AppsPageRow>()
  const finishEditing = () => {
    setConfirming(undefined)
    onEditingChange(false)
  }
  const ordered = [...rows.filter((row) => !row.system), ...rows.filter((row) => row.system)]
  return <main className="screen page-screen">
    <PageHeader title={t('desktop.title')} onExit={onBack}
      moreLabel={t('nav.more')} exitLabel={t('nav.exit')} menuCloseLabel={t('menu.close')}
      menu={[{ key: 'edit', label: editing ? t('apps.done') : t('apps.editDesktop'), onClick: () => { if (editing) finishEditing(); else onEditingChange(true) } }]} />
    <div className="page-list">
      {rows.length === 0 && <div className="page-empty">
        <span className="page-empty-icon"><LayoutGrid size={26} /></span>
        <p>{t('drawer.empty')}</p>
      </div>}
      <div className="home-grid">
        {ordered.map((row) => <div className="home-app" key={row.id}>
          <button className="home-app-main" aria-disabled={editing} onClick={() => { if (!editing) row.onOpen() }}>
            <AppBadge icon={row.icon} tone={row.tone} size={58} />
            <span className="home-app-name">{row.name}</span>
          </button>
          {editing && !row.system && row.onUninstall && <button className="home-app-remove" aria-label={`${t('app.uninstall')} ${row.name}`}
            onClick={() => setConfirming(row)}><Minus size={14} strokeWidth={3} /></button>}
        </div>)}
      </div>
    </div>
    {editing && confirming && <div className="dialog-layer">
      <button className="dialog-backdrop" aria-label={t('menu.close')} onClick={() => setConfirming(undefined)} />
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={confirming.name}>
        <strong>{t('app.uninstall')} · {confirming.name}</strong>
        <p>{t('confirm.body.uninstall')}</p>
        <div className="dialog-actions">
          <button onClick={() => setConfirming(undefined)}>{t('confirm.cancel')}</button>
          <button className="danger" onClick={() => { const row = confirming; setConfirming(undefined); void row.onUninstall?.() }}>{t('confirm.ok.uninstall')}</button>
        </div>
      </div>
    </div>}
  </main>
}
