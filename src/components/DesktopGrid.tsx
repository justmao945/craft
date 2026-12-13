import { LoaderCircle, Settings, Store } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RefObject } from 'react'
import { appSettings } from '../native'
import { DESKTOP_COLUMNS, DESKTOP_LAYOUT_KEY, normalizeDesktop } from '../appDesktop'
import type { DesktopEntry } from '../appDesktop'
import type { MenuAnchor } from '../desktopGeometry'
import type { Translator } from '../i18n'
import { AppIcon, FolderIcon } from './AppIcon'
import { AppGlyph } from './AppGlyph'
import type { FolderMemberIcon } from './AppIcon'
import type { DrawerRow } from './Drawer'
import { AppContextMenu } from './AppContextMenu'
import { useBackGesture } from './backGesture'
import { useDesktopDrag } from './useDesktopDrag'
/** A phone home screen: installed apps, folders and the Store/Settings icons on a sparse grid. */
export function DesktopGrid({ drawerRef, rows, query, openFolderId, onOpenFolder, onOpenStore, onOpenSettings, onUninstall, t }: {
  drawerRef: RefObject<HTMLElement | null>
  rows: DrawerRow[]
  query: string
  openFolderId?: string
  onOpenFolder: (id?: string) => void
  onOpenStore: () => void
  onOpenSettings: () => void
  onUninstall: (id: string) => Promise<void>
  t: Translator
}) {
  const [entries, setEntries] = useState<DesktopEntry[]>(() => normalizeDesktop([], rows))
  const [loaded, setLoaded] = useState(false)
  const [capacity, setCapacity] = useState(3)
  const [actions, setActions] = useState<{ id: string; anchor: MenuAnchor }>()
  const [portalHost, setPortalHost] = useState<HTMLElement>()
  const [folderClosing, setFolderClosing] = useState(false)
  const folderCloseTimer = useRef<number | undefined>(undefined)
  const entriesRef = useRef(entries)
  const rowsRef = useRef(rows)
  const capacityRef = useRef(capacity)
  const gridRef = useRef<HTMLDivElement>(null)
  const folderRef = useRef<HTMLDivElement>(null)
  const swallowClick = useRef(false)
  const rowIds = rows.map((row) => row.id).join('\0')
  const swallowNextClick = () => {
    swallowClick.current = true
    window.setTimeout(() => { swallowClick.current = false }, 0)
  }
  const { drag, start, shieldDrawerTouch, ghostRef } = useDesktopDrag({
    entries, setEntries, entriesRef, rows, query, openFolderId,
    drawerRef, gridRef, folderRef, setActions, onOpenFolder, swallowNextClick,
  })
  useLayoutEffect(() => { setPortalHost(gridRef.current?.closest<HTMLElement>('.app-drawer') ?? drawerRef.current ?? undefined) }, [drawerRef])
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  useLayoutEffect(() => { capacityRef.current = capacity }, [capacity])

  useEffect(() => { rowsRef.current = rows }, [rows])
  useEffect(() => {
    let live = true
    void appSettings.get<unknown>(DESKTOP_LAYOUT_KEY, []).then((saved) => {
      if (!live) return
      const next = normalizeDesktop(saved, rowsRef.current, capacityRef.current)
      entriesRef.current = next
      setEntries(next)
      setLoaded(true)
    }, () => { if (live) setLoaded(true) })
    return () => { live = false }
  }, [])

  /** Tile rows that fit the visible desktop without scrolling, so every visible cell is a real drop target. */
  useLayoutEffect(() => {
    const grid = gridRef.current
    const view = grid?.closest<HTMLElement>('.drawer-works')
    if (!grid || !view) return
    const measure = () => {
      let row = 0
      for (const child of Array.from(grid.children)) row = Math.max(row, child.getBoundingClientRect().height)
      const gap = parseFloat(getComputedStyle(grid).rowGap) || 0
      const top = grid.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
      const available = view.clientHeight - top - (parseFloat(getComputedStyle(view).paddingBottom) || 0)
      setCapacity(Math.max(2, Math.floor((available + gap) / ((row || 76) + gap))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(view)
    return () => observer.disconnect()
  }, [rowIds, loaded])

  useEffect(() => {
    if (!loaded) return
    const next = normalizeDesktop(entriesRef.current, rowsRef.current, capacityRef.current)
    if (JSON.stringify(next) === JSON.stringify(entriesRef.current)) return
    entriesRef.current = next
    setEntries(next)
    void appSettings.set(DESKTOP_LAYOUT_KEY, next).catch(() => {})
  }, [loaded, rowIds])

  useEffect(() => () => {
    if (folderCloseTimer.current !== undefined) window.clearTimeout(folderCloseTimer.current)
  }, [])

  const open = (row: DrawerRow) => {
    if (swallowClick.current) return
    if (openFolderId) { closeFolder(() => row.onOpen?.()); return }
    row.onOpen?.()
  }

  const closeFolder = (done?: () => void) => {
    if (folderCloseTimer.current !== undefined) return
    if (!openFolderId) { done?.(); return }
    setFolderClosing(true)
    folderCloseTimer.current = window.setTimeout(() => {
      folderCloseTimer.current = undefined
      setFolderClosing(false)
      onOpenFolder(undefined)
      done?.()
    }, 170)
  }

  const memberIconOf = (id: string): FolderMemberIcon | undefined => {
    if (id === 'store') return { id, icon: Store, tone: 'store' }
    if (id === 'settings') return { id, icon: Settings, tone: 'settings' }
    const row = byId.get(id)
    return row ? { id: row.id, icon: row.icon, tone: row.tone } : undefined
  }
  const sourceRow = drag ? byId.get(drag.sourceId) : undefined
  const sourceMember = drag ? memberIconOf(drag.sourceId) : undefined
  const sourceFolder = drag && entries.find((entry) => entry.id === drag.sourceId && entry.kind === 'folder')
  const actionsRow = actions ? byId.get(actions.id) : undefined
  useBackGesture(actions !== undefined, () => setActions(undefined))
  const appTile = (row: DrawerRow, insideFolder = false, slot?: number) => {
    const active = drag?.active && drag.sourceId === row.id
    const merging = !!(drag?.active && drag.intent.kind === 'desktop-merge' && drag.intent.targetId === row.id && sourceMember && (drag.sourceKind === 'app' || drag.sourceKind === 'system'))
    const swapping = !!(drag?.active && drag.intent.kind === 'desktop-swap' && drag.intent.targetId === row.id)
    const showTarget = merging || swapping
    const label = `${row.name}, ${row.working?.text ?? `${row.status.text} ${row.status.detail}`}`
    return <button key={insideFolder ? `folder-member-${row.id}` : row.id}
      className={`app-tile${active ? ' drag-source' : ''}${showTarget ? ' drop-target' : ''}${merging ? ' merge-target' : ''}`}
      disabled={!row.onOpen} aria-label={label} title={`${row.name} · ${row.working?.text ?? row.status.text}`}
      data-desktop-entry={!insideFolder ? row.id : undefined} data-desktop-kind={!insideFolder ? 'app' : undefined}
      data-desktop-slot={!insideFolder ? slot : undefined} data-folder-member={insideFolder ? row.id : undefined}
      onPointerDown={(event) => start(event, { id: row.id, kind: 'app' }, insideFolder)}
      onTouchMove={shieldDrawerTouch} onTouchEnd={shieldDrawerTouch}
      onContextMenu={(event) => event.preventDefault()} onClick={() => open(row)}>
      {merging
        ? <FolderIcon preview members={[{ id: row.id, icon: row.icon, tone: row.tone }, sourceMember!]} />
        : <AppIcon tone={row.tone} badge={row.working ? <span className="app-badge live">{row.working.waiting ? <i /> : <LoaderCircle className="spin" size={12} />}</span> : undefined}>
          <AppGlyph icon={row.icon} size={insideFolder ? 34 : 30} />
        </AppIcon>}
      <span className="app-name">{row.name}</span>
    </button>
  }

  const folderTile = (entry: DesktopEntry & { kind: 'folder' }) => {
    const members = entry.appIds.map(memberIconOf).filter((item): item is FolderMemberIcon => !!item)
    const active = drag?.active && drag.sourceId === entry.id
    const merging = !!(drag?.active && drag.intent.kind === 'desktop-merge' && drag.intent.targetId === entry.id)
    const swapping = !!(drag?.active && drag.intent.kind === 'desktop-swap' && drag.intent.targetId === entry.id)
    return <button key={entry.id}
      className={`app-tile folder-tile${active ? ' drag-source' : ''}${merging || swapping ? ' drop-target' : ''}${merging ? ' merge-target' : ''}`}
      aria-label={t('drawer.openFolder', { name: entry.name || t('drawer.folder') })}
      data-desktop-entry={entry.id} data-desktop-kind="folder" data-desktop-slot={entry.slot}
      onPointerDown={(event) => start(event, entry)} onTouchMove={shieldDrawerTouch} onTouchEnd={shieldDrawerTouch}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => { if (!swallowClick.current) { setFolderClosing(false); onOpenFolder(entry.id) } }}>
      <FolderIcon preview={merging} members={merging && sourceMember ? [...members, sourceMember] : members} />
      <span className="app-name">{entry.name || t('drawer.folder')}</span>
    </button>
  }

  /** Store and Settings are movable and swappable, but never folder members. */
  const systemTile = (entry: { id: 'store' | 'settings'; kind: 'system'; slot?: number }, insideFolder = false) => {
    const store = entry.id === 'store'
    const active = drag?.active && drag.sourceId === entry.id
    const merging = !!(drag?.active && drag.intent.kind === 'desktop-merge' && drag.intent.targetId === entry.id && sourceMember && (drag.sourceKind === 'app' || drag.sourceKind === 'system'))
    const target = !!(drag?.active && drag.intent.kind === 'desktop-swap' && drag.intent.targetId === entry.id)
    return <button key={insideFolder ? `folder-member-${entry.id}` : entry.id}
      className={`app-tile system-tile${active ? ' drag-source' : ''}${target || merging ? ' drop-target' : ''}${merging ? ' merge-target' : ''}`}
      aria-label={store ? t('store.title') : t('settings.title')}
      data-desktop-entry={!insideFolder ? entry.id : undefined} data-desktop-kind={!insideFolder ? 'system' : undefined}
      data-desktop-slot={!insideFolder ? entry.slot : undefined} data-folder-member={insideFolder ? entry.id : undefined}
      onPointerDown={(event) => start(event, { id: entry.id, kind: 'system' }, insideFolder)} onTouchMove={shieldDrawerTouch} onTouchEnd={shieldDrawerTouch}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        if (swallowClick.current) return
        onOpenFolder(undefined)
        if (store) onOpenStore()
        else onOpenSettings()
      }}>
      {merging
        ? <FolderIcon preview members={[{ id: entry.id, icon: store ? Store : Settings, tone: store ? 'store' : 'settings' }, sourceMember!]} />
        : <AppIcon tone={store ? 'store' : 'settings'}><AppGlyph icon={store ? Store : Settings} size={insideFolder ? 34 : 30} /></AppIcon>}
      <span className="app-name">{store ? t('store.title') : t('settings.title')}</span>
    </button>
  }

  const needle = query.trim().toLocaleLowerCase()
  const openFolder = entries.find((entry): entry is DesktopEntry & { kind: 'folder' } => entry.id === openFolderId && entry.kind === 'folder')
  useEffect(() => { if (openFolderId && !openFolder) onOpenFolder(undefined) }, [openFolderId, openFolder, onOpenFolder])

  const maxSlot = entries.reduce((max, entry) => Math.max(max, entry.slot), 0)
  let slotCount = Math.max(12, capacity * DESKTOP_COLUMNS)
  while (slotCount <= maxSlot) slotCount += DESKTOP_COLUMNS
  const bySlot = new Map(entries.map((entry) => [entry.slot, entry]))

  const overlay = <>
    {drag?.active && <div ref={ghostRef} className={`app-drag-ghost${drag.intent.kind === 'desktop-merge' ? ' merging' : ''}`}>
        {sourceFolder?.kind === 'folder'
          ? <FolderIcon members={sourceFolder.appIds.map(memberIconOf).filter((item): item is FolderMemberIcon => !!item)} />
          : sourceRow ? <AppIcon tone={sourceRow.tone}><AppGlyph icon={sourceRow.icon} size={drag.fromFolder && !drag.outside ? 34 : 30} /></AppIcon>
            : drag.sourceKind === 'system'
              ? <AppIcon tone={drag.sourceId === 'store' ? 'store' : 'settings'}><AppGlyph icon={drag.sourceId === 'store' ? Store : Settings} size={30} /></AppIcon>
              : null}
    </div>}
    {openFolder && <div ref={folderRef} className={`folder-scrim${drag?.outside ? ' dragging-out' : ''}${drag?.active && drag.fromFolder ? ' folder-dragging' : ''}${folderClosing ? ' closing' : ''}`} onClick={() => closeFolder()}>
      <section className="folder-popover" role="dialog" aria-modal="true" aria-label={openFolder.name || t('drawer.folder')}
        onClick={(event) => { event.stopPropagation(); if (!swallowClick.current) closeFolder() }}>
        <h2 className="folder-name">{openFolder.name || t('drawer.folder')}</h2>
        <div className="app-grid folder-members">
          {openFolder.appIds.map((id) => id === 'store' || id === 'settings'
            ? systemTile({ id, kind: 'system' }, true)
            : byId.has(id) ? appTile(byId.get(id)!, true) : null)}
        </div>
      </section>
    </div>}
  </>

  return <>
    <div ref={gridRef} className={`app-grid desktop-grid${drag?.active && (!drag.fromFolder || drag.outside) ? ' desktop-dragging' : ''}`}>
      {needle
        ? rows.filter((row) => row.name.toLocaleLowerCase().includes(needle)).map((row) => appTile(row))
        : Array.from({ length: slotCount }, (_, slot) => {
          const entry = bySlot.get(slot)
          if (!entry) return <span key={`empty-${slot}`} className={`app-empty-slot${drag?.active && (!drag.fromFolder || drag.outside) && drag.intent.kind === 'desktop-slot' && drag.intent.slot === slot ? ' slot-target' : ''}`} data-desktop-slot={slot} aria-hidden="true" />
          if (entry.kind === 'app') return byId.has(entry.id) ? appTile(byId.get(entry.id)!, false, slot) : null
          if (entry.kind === 'folder') return folderTile(entry)
          return systemTile(entry)
        })}
    </div>
    {actions && actionsRow && <AppContextMenu key={actionsRow.id} row={actionsRow} anchor={actions.anchor} onClose={() => setActions(undefined)} onUninstall={onUninstall} t={t} />}
    {portalHost && createPortal(overlay, portalHost)}
  </>
}
