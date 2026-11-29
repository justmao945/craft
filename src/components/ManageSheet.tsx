import { FolderGit2, Trash2, X } from 'lucide-react'
import type { Translator } from '../i18n'
import type { Gift } from '../types'

/** The sheet that manages the installed release and the development project independently. */
export function ManageSheet({ gift, confirmAction, busy, onAction, onVersions, onClose, t }: {
  gift: Gift
  confirmAction: 'uninstall' | 'project' | undefined
  busy: boolean
  onAction: (action: 'uninstall' | 'project') => void
  onVersions: () => void
  onClose: () => void
  t: Translator
}) {
  return <div className="sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="bottom-sheet manage-sheet" role="dialog" aria-modal="true" aria-label={gift.name}>
      <div className="sheet-handle" />
      <header><div><h2>{gift.name}</h2><p>{t('manage.subtitle')}</p></div>
        <button className="round-icon" aria-label={t('menu.close')} onClick={onClose}><X size={19} /></button></header>
      {gift.hasWorkspace && <button className="manage-action" onClick={onVersions}>
        <FolderGit2 size={18} /><span><strong>{t('versions.title')}</strong></span>
      </button>}
      {!!gift.releaseSnapshotId && <button className={`manage-action ${confirmAction === 'uninstall' ? 'confirming' : ''}`} disabled={busy}
        onClick={() => onAction('uninstall')}>
        <Trash2 size={18} /><span><strong>{confirmAction === 'uninstall' ? t('manage.uninstallConfirm') : t('manage.uninstall')}</strong><small>{t('manage.uninstallHint')}</small></span>
      </button>}
      {gift.hasWorkspace && <button className={`manage-action ${confirmAction === 'project' ? 'confirming' : ''}`} disabled={busy}
        onClick={() => onAction('project')}>
        <Trash2 size={18} /><span><strong>{confirmAction === 'project' ? t('manage.projectConfirm') : t('manage.deleteProject')}</strong><small>{t('manage.projectHint')}</small></span>
      </button>}
    </section>
  </div>
}
