import { Search } from 'lucide-react'
import type { RefObject } from 'react'
import type { AppGlyphIcon } from './AppGlyph'
import type { AppState } from '../appPresentation'
import type { Translator } from '../i18n'
import { AppStore } from './AppStore'
import type { AppStoreRow, AppStoreState } from './AppStore'
import { DesktopGrid } from './DesktopGrid'
import './launcher.css'

/** An installed app on the home pane; metadata also feeds its long-press information sheet. */
export interface DrawerRow {
  id: string
  icon: AppGlyphIcon
  tone: string
  name: string
  status: { state: AppState; text: string; detail: string }
  working?: { text: string; waiting: boolean }
  version?: string
  source?: string
  onOpen?: () => void
}

/** A phone-style home screen with the app store and settings as ordinary movable icons. */
export function Drawer({ drawerRef, inert, query, rows, repositoryRows, repositoryState, onQuery, onRetryRepository, onOpenSettings, storeOpen, onOpenStore, onCloseStore, onUninstall, openFolderId, onOpenFolder, emptyLabel, t }: {
  drawerRef: RefObject<HTMLElement | null>
  inert: boolean
  query: string
  rows: DrawerRow[]
  repositoryRows: AppStoreRow[]
  repositoryState: AppStoreState
  onQuery: (query: string) => void
  onRetryRepository: () => void
  onOpenSettings: () => void
  storeOpen: boolean
  onOpenStore: () => void
  onCloseStore: () => void
  onUninstall: (id: string) => Promise<void>
  openFolderId?: string
  onOpenFolder: (id?: string) => void
  emptyLabel: string
  t: Translator
}) {
  const needle = query.trim().toLocaleLowerCase()
  const filteredCount = needle ? rows.filter((row) => row.name.toLocaleLowerCase().includes(needle)).length : rows.length
  const search = <label className="drawer-search"><Search size={16} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>
  return (
    <aside ref={drawerRef} className="drawer app-drawer" role="dialog" aria-modal="true" aria-label={t('drawer.title')} inert={inert}>
    <div className="desktop-home" inert={storeOpen}>
      <div className="drawer-works">
        <DesktopGrid drawerRef={drawerRef} rows={rows} query={query} openFolderId={openFolderId} onOpenFolder={onOpenFolder}
          onOpenStore={onOpenStore} onOpenSettings={onOpenSettings} onUninstall={onUninstall} t={t} />
        {filteredCount === 0 && repositoryState === 'ready' && <p className="drawer-empty">{emptyLabel}</p>}
      </div>
      {search}
    </div>

    {storeOpen && <AppStore rows={repositoryRows} state={repositoryState} query={query} onQuery={onQuery}
      onRetry={onRetryRepository} onClose={onCloseStore} t={t} />}
  </aside>
  )
}
