import { Check, Clock3, X } from 'lucide-react'
import type { VersionGroup } from '../versionGroups'
import type { Translator } from '../i18n'


/** A version history as a bottom sheet, newest first, with a rollback where a build exists. */
export function VersionsSheet({ title, subtitle, groups, busy, empty, onClose, t }: {
  title: string
  subtitle: string
  groups: VersionGroup[]
  /** A rollback is running. */
  busy: boolean
  /** Shown instead of the list when every group is empty. */
  empty: string
  onClose: () => void
  t: Translator
}) {
  const filled = groups.filter((group) => group.rows.length > 0)
  return <div className="sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="bottom-sheet versions-sheet" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sheet-handle" />
      <header><div><h2>{title}</h2><p>{subtitle}</p></div><button className="round-icon" aria-label={t('versions.close')} onClick={onClose}><X size={19} /></button></header>
      {filled.length === 0 ? <div className="empty-versions"><Clock3 size={25} /><p>{empty}</p></div> : filled.map((group) => <section key={group.id} className="version-group">
        {group.title && <p className="version-group-title">{group.title}</p>}
        <div className="version-list">
          {group.rows.map((row) => <div className="version-row" key={row.id}>
            <span className="version-node">{row.current ? <Check size={15} /> : null}</span>
            <div><strong>{row.title}</strong><small>{row.detail}</small></div>
            {row.onRollback && <button disabled={busy} onClick={row.onRollback}>{row.rollbackLabel}</button>}
          </div>)}
        </div>
      </section>)}
    </section>
  </div>
}
