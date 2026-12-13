import { Check, ChevronRight, Copy, Info, LoaderCircle, Pencil, Play, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import type { Translator } from '../shared/i18n'
import { AppIcon } from '../components/AppIcon'
import { AppGlyph } from '../components/AppGlyph'
import type { DrawerRow } from '../components/Drawer'
import type { MenuAnchor } from './desktopGeometry'

type SheetMode = 'actions' | 'info' | 'uninstall'

/** The pressed App's raised icon, three quick actions, then a real open/status card. */
export function AppContextMenu({ row, anchor, onClose, onUninstall, t }: {
  row: DrawerRow
  anchor: MenuAnchor
  onClose: () => void
  onUninstall: (id: string) => Promise<void>
  t: Translator
}) {
  const [mode, setMode] = useState<SheetMode>('actions')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const uninstall = async () => {
    if (row.system) return
    setBusy(true)
    try { await onUninstall(row.id); onClose() } catch { setBusy(false) }
  }
  const copyId = () => {
    void navigator.clipboard?.writeText(`${row.name}\n${row.id}`).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    }).catch(() => {})
  }
  const open = () => {
    if (!row.onOpen) return
    onClose()
    row.onOpen()
  }

  return <div className="app-actions-layer">
    <div className="app-actions-backdrop" aria-hidden="true" onPointerDown={onClose} />
    {mode === 'actions' && <div className="app-context-source" style={{ left: anchor.iconLeft - 6, top: anchor.iconTop - 6 }}>
      <AppIcon tone={row.tone}><AppGlyph icon={row.icon} size={32} /></AppIcon>
      <span className="app-context-source-name">{row.name}</span>
      <span className="app-context-pencil" aria-hidden="true"><Pencil size={10} /></span>
    </div>}
    <div className={`app-context-anchor ${anchor.placement}`} style={{ left: anchor.left, top: anchor.top }}>
      {mode === 'actions' && <>
        <section className={`app-context-quick${row.system ? ' two' : ''}`} role="dialog" aria-modal="true" aria-label={row.name}>
          {!row.system && <button className="danger" onClick={() => setMode('uninstall')}>
            <span className="app-context-quick-icon"><Trash2 size={19} /></span>
            <span>{t('app.uninstall')}</span>
          </button>}
          <button onClick={() => setMode('info')}>
            <span className="app-context-quick-icon"><Info size={19} /></span>
            <span>{t('app.info')}</span>
          </button>
          <button onClick={copyId}>
            <span className="app-context-quick-icon">{copied ? <Check size={19} /> : <Copy size={19} />}</span>
            <span>{t(copied ? 'app.copied' : 'app.copyId')}</span>
          </button>
        </section>
        <section className="app-context-sheet" role="dialog" aria-modal="true" aria-label={row.name}>
          <button className="app-context-row" disabled={!row.onOpen} onClick={open}>
            <span className="app-context-row-icon"><Play size={18} fill="currentColor" /></span>
            <span className="app-context-row-copy"><strong>{t('app.open')}</strong><small>{row.status.text}</small></span>
            <ChevronRight size={17} />
          </button>
          <div className="app-context-meta">
            <span>{t('app.infoVersion')}</span><strong>{row.version || '—'}</strong>
            <span>{t('app.infoSource')}</span><strong>{row.source || 'Craft'}</strong>
            <span>{t('app.infoStatus')}</span><strong>{row.status.text} · {row.status.detail}</strong>
          </div>
        </section>
      </>}
      {mode !== 'actions' && <section className={`app-context-menu mode-${mode}`} role="dialog" aria-modal="true" aria-label={row.name}>
        <header className="app-context-header">
          <AppIcon tone={row.tone}><AppGlyph icon={row.icon} size={20} /></AppIcon>
          <span><strong>{row.name}</strong><small>{row.status.text}</small></span>
          <button className="round-icon" aria-label={t('menu.close')} onClick={onClose}><X size={15} /></button>
        </header>
        {mode === 'info' && <div className="app-info-grid">
          <span>{t('app.infoName')}</span><strong>{row.name}</strong>
          <span>{t('app.infoId')}</span><code>{row.id}</code>
          <span>{t('app.infoVersion')}</span><strong>{row.version || '—'}</strong>
          <span>{t('app.infoSource')}</span><strong>{row.source || 'Craft'}</strong>
          <span>{t('app.infoStatus')}</span><strong>{row.status.text} · {row.status.detail}</strong>
        </div>}
        {mode === 'uninstall' && !row.system && <div className="app-uninstall-confirm">
          <p>{t('confirm.body.uninstall')}</p>
          <div><button onClick={() => setMode('actions')} disabled={busy}>{t('confirm.cancel')}</button>
            <button className="danger" onClick={() => void uninstall()} disabled={busy}>
              {busy && <LoaderCircle className="spin" size={14} />}{t('confirm.ok.uninstall')}
            </button></div>
        </div>}
      </section>}
    </div>
  </div>
}
