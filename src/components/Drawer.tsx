import { ChevronRight, Compass, MessageCircle, Plus, Search, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Translator } from '../i18n'
import { CraftMark, WorkRow } from './workBits'

/** A Gift row of the drawer; the app resolves its name, status and live work state. */
export interface DrawerRow {
  id: string
  icon: LucideIcon
  tone: string
  name: string
  status: string
  working?: { text: string; waiting: boolean }
}

/** The side drawer: the assistant, every Gift, and the Square and settings shortcuts. A new Gift
 *  starts from the + at the top right. */
export function Drawer({ homeActive, query, rows, newGiftRow, onQuery, onOpenGift, onManageGift, onNewGift, onOpenNewGift, onOpenGeneral, onOpenSquare, onOpenSettings, onClose, modelLabel, emptyLabel, t }: {
  homeActive: boolean
  query: string
  rows: DrawerRow[]
  /** Status of the new-Gift conversation left working; absent when there is none to show. */
  newGiftRow?: { status: string; working?: { text: string; waiting: boolean } }
  onQuery: (query: string) => void
  onOpenGift: (id: string) => void
  onManageGift: (id: string) => void
  onNewGift: () => void
  onOpenNewGift: () => void
  onOpenGeneral: () => void
  onOpenSquare: () => void
  onOpenSettings: () => void
  onClose: () => void
  modelLabel: string
  emptyLabel: string
  t: Translator
}) {
  return <>
    <button className="drawer-dismiss" aria-label={t('menu.close')} onClick={onClose} />
    <aside className="drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')}>
      <header className="drawer-head"><CraftMark /><strong>Craft</strong>
        <button className="drawer-new" aria-label={t('workspace.newGift')} onClick={onNewGift}><Plus size={22} /></button>
      </header>
      <button className={`drawer-link ${homeActive ? 'active' : ''}`} onClick={onOpenGeneral}><MessageCircle size={20} /><span>{t('workspace.general')}</span></button>
      <p className="drawer-label">{t('drawer.works')}</p>
      <label className="drawer-search"><Search size={17} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>
      <div className="drawer-works">
        {newGiftRow && !query.trim() && <WorkRow icon={Sparkles} tone="mint" name={t('workspace.newGift')} status={newGiftRow.status} working={newGiftRow.working}
          onOpen={onOpenNewGift} />}
        {rows.map(({ id, icon: Icon, tone, name, status, working }) => <WorkRow key={id} icon={Icon} tone={tone} name={name} status={status} working={working}
          onOpen={() => onOpenGift(id)}
          onManage={() => onManageGift(id)} />)}
        {rows.length === 0 && <p className="drawer-empty">{emptyLabel}</p>}
      </div>
      <nav className="drawer-foot">
        <button onClick={onOpenSquare}><Compass size={20} /><span>{t('discover.title')}</span><ChevronRight size={16} /></button>
        <button onClick={onOpenSettings}><Sparkles size={20} /><span>{t('profile.model')}</span><small>{modelLabel}</small></button>
      </nav>
      <p className="drawer-about">{t('profile.dataLocal')} · {t('profile.version')}</p>
    </aside>
  </>
}
