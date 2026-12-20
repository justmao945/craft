import { ChevronRight } from 'lucide-react'
import { useEffect } from 'react'
import type { Translator } from '../shared/i18n'
import type { StorageStatus } from '../shared/types'

/** The Craft tile on the page colour while the saved session and the storage state load, so no default
 *  screen flashes. Once `leaving`, it fades out over the content that replaced it and reports `onGone`.
 *  A timer, not the animation's end event, ends it: the launch splash must never wait on CSS. */
export function BootScreen({ leaving, onGone }: { leaving: boolean; onGone: () => void }) {
  useEffect(() => {
    if (!leaving) return
    const timeout = setTimeout(onGone, 240)
    return () => clearTimeout(timeout)
  }, [leaving, onGone])
  return <div className={`boot-screen${leaving ? ' boot-leave' : ''}`}><span className="boot-tile" /></div>
}

/** The gate shown until shared storage is authorized, or when the bridge reports a hard error. */
export function StorageGate({ status, error, onAuthorize, t }: {
  status?: StorageStatus
  error: string
  onAuthorize: () => void
  t: Translator
}) {
  return <div className="app-shell">
    <main className="screen storage-screen">
      <h1>{t('storage.title')}</h1>
      <p>{t('storage.body')}</p>
      {status?.path && <code>{status.path}</code>}
      {error && <p className="storage-error" role="alert">{error}</p>}
      <button className="primary-button" onClick={onAuthorize}>{t('storage.authorize')}<ChevronRight size={18} /></button>
      <small>{t('storage.hint')}</small>
    </main>
  </div>
}
