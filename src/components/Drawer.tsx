import { Search } from 'lucide-react'
import type { RefObject } from 'react'
import type { AppGlyphIcon } from './AppGlyph'
import type { AppState } from '../app/appPresentation'
import type { Translator } from '../shared/i18n'
import { DesktopGrid } from '../desktop/DesktopGrid'
import { useDesktopPreviewHost } from '../app/useDesktopPreviewHost'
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
  /** Built-in system App; runnable and movable like any App, but not uninstallable. */
  system?: boolean
  onOpen?: () => void
}

/** A phone-style home screen; App Store and Settings are ordinary system Apps on it. */
export function Drawer({ drawerRef, previewHostRef, previewOpen, inert, query, rows, onQuery, onUninstall, openFolderId, onOpenFolder, emptyLabel, t }: {
  drawerRef: RefObject<HTMLElement | null>
  previewHostRef: RefObject<HTMLDivElement | null>
  previewOpen: boolean
  inert: boolean
  query: string
  rows: DrawerRow[]
  onQuery: (query: string) => void
  onUninstall: (id: string) => Promise<void>
  openFolderId?: string
  onOpenFolder: (id?: string) => void
  emptyLabel: string
  t: Translator
}) {
  // This component mounts with the real desktop DOM. Owning the effect here avoids a host ref
  // staying empty forever when the top-level App initially returned its boot screen.
  useDesktopPreviewHost({ hostRef: previewHostRef })
  const needle = query.trim().toLocaleLowerCase()
  const filteredCount = needle ? rows.filter((row) => row.name.toLocaleLowerCase().includes(needle)).length : rows.length
  const search = <label className="drawer-search"><Search size={16} /><input type="search" aria-label={t('drawer.search')} placeholder={t('drawer.search')} value={query} onChange={(event) => onQuery(event.target.value)} /></label>
  return (
    <aside ref={drawerRef} className="drawer app-drawer" aria-label={t('drawer.title')} inert={inert}>
    <div className="desktop-home" inert={previewOpen}>
      <div className="drawer-works">
        <DesktopGrid drawerRef={drawerRef} rows={rows} query={query} openFolderId={openFolderId} onOpenFolder={onOpenFolder}
          onUninstall={onUninstall} t={t} />
        {filteredCount === 0 && <p className="drawer-empty">{emptyLabel}</p>}
      </div>
      {search}
    </div>
    <div ref={previewHostRef} className="desktop-app-host" aria-hidden="true" />
  </aside>
  )
}
