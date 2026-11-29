import { Check, Clock3, X } from 'lucide-react'
import type { Translator } from '../i18n'
import type { Gift, Snapshot } from '../types'

/** The snapshot history of a Gift's project, newest first, with a rollback per build. */
export function VersionsSheet({ gift, versions, rollingBack, locale, onRollback, onClose, t }: {
  gift: Gift
  versions: Snapshot[]
  rollingBack: boolean
  locale: string
  onRollback: (snapshot: Snapshot) => void
  onClose: () => void
  t: Translator
}) {
  return <div className="sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="bottom-sheet versions-sheet" role="dialog" aria-modal="true" aria-label={t('versions.title')}>
      <div className="sheet-handle" />
      <header><div><h2>{t('versions.title')}</h2><p>{gift.name}</p></div><button className="round-icon" aria-label={t('versions.close')} onClick={onClose}><X size={19} /></button></header>
      <div className="version-list">
        {versions.length === 0 ? <div className="empty-versions"><Clock3 size={25} /><p>{t('versions.empty')}</p></div> : versions.map((snapshot, index) => <div className="version-row" key={snapshot.id}>
          <span className="version-node">{index === 0 ? <Check size={15} /> : null}</span>
          <div><strong>{snapshot.message}</strong><small>{new Date(snapshot.createdAt).toLocaleString(locale)}</small></div>
          <button disabled={rollingBack || !snapshot.buildId} onClick={() => onRollback(snapshot)}>{t('versions.rollback')}</button>
        </div>)}
      </div>
    </section>
  </div>
}
