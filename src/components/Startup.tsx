import { ChevronRight } from 'lucide-react'
import type { Translator } from '../shared/i18n'
import type { StorageStatus } from '../shared/types'

/** Plain page background while the saved session and the storage state load: no default screen
 *  may flash. */
export function BootScreen() {
  return <div className="app-shell" />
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
