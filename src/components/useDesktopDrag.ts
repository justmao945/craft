import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react'
import type { TouchEvent as ReactTouchEvent, PointerEvent as ReactPointerEvent } from 'react'
import { appSettings } from '../native'
import { DESKTOP_LAYOUT_KEY, dropDesktopEntry, insertDesktopEntry, moveDesktopToSlot, reorderFolderApp } from '../appDesktop'
import type { DesktopEntry } from '../appDesktop'
import { contextMenuAnchor, resolveDesktopIntent } from '../desktopGeometry'
import type { DesktopDragIntent, DropCell, EntryKind, MenuAnchor } from '../desktopGeometry'
import type { DrawerRow } from './Drawer'

const LIFT_HOLD_MS = 220
const LONG_PRESS_MS = 600
const REORDER_DEBOUNCE_MS = 120
const MOVE_SLOP = 8
const MENU_DRAG_SLOP = 12
const SCROLL_EDGE = 78
const SCROLL_MAX_STEP = 13

type DragPhase = 'pressing' | 'lifted' | 'menu' | 'dragging'

export type DragIntent = DesktopDragIntent
export interface DragView {
  phase: DragPhase
  active: boolean
  sourceId: string
  sourceKind: EntryKind
  fromFolder: boolean
  outside: boolean
  intent: DragIntent
}

interface Session {
  pointerId: number
  phase: DragPhase
  sourceId: string
  sourceKind: EntryKind
  fromFolder: boolean
  folderId?: string
  startX: number
  startY: number
  x: number
  y: number
  grabX: number
  grabY: number
  originLeft: number
  originTop: number
  outside: boolean
  intent: DragIntent
  aimKey: string
  scrollEl?: HTMLElement
  autoScrollFrame?: number
  liftTimer?: number
  menuTimer?: number
  previewTimer?: number
  element: HTMLElement
  baseEntries: DesktopEntry[]
  cells: DropCell[]
  folderCells: DropCell[]
}

interface UseDesktopDragOptions {
  entries: DesktopEntry[]
  setEntries: Dispatch<SetStateAction<DesktopEntry[]>>
  entriesRef: MutableRefObject<DesktopEntry[]>
  rows: DrawerRow[]
  query: string
  openFolderId?: string
  drawerRef: RefObject<HTMLElement | null>
  gridRef: RefObject<HTMLDivElement | null>
  folderRef: RefObject<HTMLDivElement | null>
  setActions: (actions: { id: string; anchor: MenuAnchor } | undefined) => void
  onOpenFolder: (id?: string) => void
  swallowNextClick: () => void
}

function toView(session: Session): DragView {
  return {
    phase: session.phase,
    active: session.phase === 'lifted' || session.phase === 'dragging',
    sourceId: session.sourceId,
    sourceKind: session.sourceKind,
    fromFolder: session.fromFolder,
    outside: session.outside,
    intent: session.intent,
  }
}

function intentKey(intent: DragIntent, outside: boolean): string {
  switch (intent.kind) {
    case 'none': return outside ? 'outside:none' : 'none'
    case 'folder-reorder': return `folder:${intent.targetId}:${intent.position}`
    case 'desktop-slot': return `slot:${intent.slot}`
    case 'desktop-insert': return `insert:${intent.targetId}:${intent.position}`
    case 'desktop-merge': return `merge:${intent.targetId}`
    case 'desktop-swap': return `swap:${intent.targetId}`
  }
}

/** Deterministic finite-state machine for launcher icon gestures:
 *  pressing -> lifted -> dragging (or menu -> dragging on move).
 *  Every drop target resolves to one mutually exclusive DragIntent with no live desktop reflow. */
export function useDesktopDrag({
  entries, setEntries, entriesRef, rows, query, openFolderId, drawerRef, gridRef, folderRef, setActions, onOpenFolder, swallowNextClick,
}: UseDesktopDragOptions) {
  const [drag, setDrag] = useState<DragView>()
  const rowsRef = useRef(rows)
  const openFolderRef = useRef(openFolderId)
  const sessionRef = useRef<Session | undefined>(undefined)
  const ghostRef = useRef<HTMLDivElement>(null)
  const flipRects = useRef<Map<string, DOMRect> | null>(null)
  const moveRef = useRef<(pointerId: number, x: number, y: number, kind: string) => void>(() => {})
  const finishRef = useRef<(pointerId: number, x: number, y: number, cancelled?: boolean) => void>(() => {})

  useEffect(() => { rowsRef.current = rows }, [rows])
  useEffect(() => { openFolderRef.current = openFolderId }, [openFolderId])

  const captureTiles = () => {
    const rects = new Map<string, DOMRect>()
    const scan = (container: Element | null | undefined, attr: 'desktopEntry' | 'folderMember', prefix: string) => {
      if (!container) return
      for (const child of Array.from(container.children) as HTMLElement[]) {
        const id = child.dataset[attr]
        if (!id) continue
        rects.set(`${prefix}:${id}`, child.getBoundingClientRect())
        child.getAnimations().forEach((animation) => animation.cancel())
      }
    }
    scan(gridRef.current, 'desktopEntry', 'd')
    scan(folderRef.current?.querySelector('.folder-members'), 'folderMember', 'f')
    flipRects.current = rects
  }

  const settleAllTiles = () => {
    for (const container of [gridRef.current, folderRef.current?.querySelector('.folder-members')]) {
      if (!container) continue
      for (const child of Array.from(container.children) as HTMLElement[]) {
        child.getAnimations().forEach((animation) => {
          try { animation.finish() } catch { animation.cancel() }
        })
      }
    }
  }

  const previewLayout = (next: DesktopEntry[]) => {
    if (next === entriesRef.current) return
    captureTiles()
    entriesRef.current = next
    setEntries(next)
  }

  const commit = (next: DesktopEntry[], dropRect?: DOMRect, sourceId?: string) => {
    if (next !== entriesRef.current || dropRect) {
      captureTiles()
      if (dropRect && sourceId && flipRects.current) {
        flipRects.current.set(`d:${sourceId}`, dropRect)
        flipRects.current.set(`f:${sourceId}`, dropRect)
      }
    }
    entriesRef.current = next
    setEntries(next)
    void appSettings.set(DESKTOP_LAYOUT_KEY, next).catch(() => {})
  }

  const stopTimers = (session: Session | undefined) => {
    if (!session) return
    if (session.autoScrollFrame !== undefined) window.cancelAnimationFrame(session.autoScrollFrame)
    if (session.liftTimer !== undefined) window.clearTimeout(session.liftTimer)
    if (session.menuTimer !== undefined) window.clearTimeout(session.menuTimer)
    if (session.previewTimer !== undefined) window.clearTimeout(session.previewTimer)
    session.autoScrollFrame = undefined
    session.liftTimer = undefined
    session.menuTimer = undefined
    session.previewTimer = undefined
  }

  const clearSession = (restore = false) => {
    const session = sessionRef.current
    stopTimers(session)
    if (restore && session && (session.phase === 'lifted' || session.phase === 'dragging')) {
      if (entriesRef.current !== session.baseEntries) {
        entriesRef.current = session.baseEntries
        setEntries(session.baseEntries)
      }
    }
    sessionRef.current = undefined
    setDrag(undefined)
  }

  useEffect(() => () => stopTimers(sessionRef.current), [])

  useLayoutEffect(() => {
    const targets = [gridRef.current, folderRef.current]
    const shield = (event: TouchEvent) => {
      const phase = sessionRef.current?.phase
      if (phase === 'lifted' || phase === 'dragging' || phase === 'menu') event.preventDefault()
    }
    for (const element of targets) element?.addEventListener('touchmove', shield, { passive: false })
    return () => { for (const element of targets) element?.removeEventListener('touchmove', shield) }
  }, [openFolderId, gridRef, folderRef])

  const paintGhost = () => {
    const session = sessionRef.current
    const ghost = ghostRef.current
    if (!session || !ghost) return
    ghost.style.transform = `translate3d(${session.x - session.grabX - session.originLeft}px, ${session.y - session.grabY - session.originTop}px, 0) translate(-50%, -50%)`
  }
  useLayoutEffect(() => { paintGhost() }, [drag?.active])

  useLayoutEffect(() => {
    const before = flipRects.current
    flipRects.current = null
    if (!before) return
    const animate = (container: Element | null | undefined, attr: 'desktopEntry' | 'folderMember', prefix: string) => {
      if (!container) return
      for (const child of Array.from(container.children) as HTMLElement[]) {
        const id = child.dataset[attr]
        const previous = id ? before.get(`${prefix}:${id}`) : undefined
        if (!previous) continue
        const now = child.getBoundingClientRect()
        const dx = previous.left - now.left
        const dy = previous.top - now.top
        if (Math.abs(dx) < .5 && Math.abs(dy) < .5) continue
        child.animate([
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ], { duration: 320, easing: 'cubic-bezier(.22, 1, .36, 1)' })
      }
    }
    animate(gridRef.current, 'desktopEntry', 'd')
    animate(folderRef.current?.querySelector('.folder-members'), 'folderMember', 'f')
  }, [entries, gridRef, folderRef])

  const captureGeometry = (session: Session) => {
    session.cells = Array.from(gridRef.current?.children ?? []).flatMap((child) => {
      const element = child as HTMLElement
      if (element.dataset.desktopSlot === undefined) return []
      const rect = element.getBoundingClientRect()
      return [{
        id: element.dataset.desktopEntry,
        kind: element.dataset.desktopKind as EntryKind | undefined,
        slot: Number(element.dataset.desktopSlot),
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      }]
    })
    session.folderId = session.fromFolder ? openFolderRef.current : undefined
    session.folderCells = session.fromFolder
      ? Array.from(folderRef.current?.querySelector('.folder-members')?.children ?? []).flatMap((child, index) => {
        const element = child as HTMLElement
        const id = element.dataset.folderMember
        if (!id) return []
        const rect = element.getBoundingClientRect()
        return [{ id, kind: 'app' as EntryKind, slot: index, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }]
      })
      : []
    session.scrollEl = gridRef.current?.closest<HTMLElement>('.drawer-works') ?? undefined
  }

  const resolveIntent = (session: Session, x: number, y: number): { outside: boolean; intent: DragIntent } => {
    const members = folderRef.current?.querySelector<HTMLElement>('.folder-members')?.getBoundingClientRect()
    const { exitedFolder, intent } = resolveDesktopIntent({
      sourceId: session.sourceId,
      sourceKind: session.sourceKind,
      fromFolder: session.fromFolder,
      exitedFolder: session.outside,
      prevIntent: session.intent,
      folderId: session.folderId,
      folderRect: members,
      folderCells: session.folderCells,
      desktopCells: session.cells,
      desktopTop: gridRef.current?.getBoundingClientRect().top ?? 0,
      x,
      y,
    })
    return { outside: exitedFolder, intent }
  }

  const applyAim = (session: Session, x: number, y: number): boolean => {
    const { outside, intent } = resolveIntent(session, x, y)
    const key = intentKey(intent, outside)
    if (key === session.aimKey) return false
    session.aimKey = key
    session.outside = outside
    session.intent = intent
    if (session.previewTimer !== undefined) {
      window.clearTimeout(session.previewTimer)
      session.previewTimer = undefined
    }
    const schedulePreview = (compute: () => DesktopEntry[]) => {
      session.previewTimer = window.setTimeout(() => {
        session.previewTimer = undefined
        if (sessionRef.current !== session || session.phase !== 'dragging' || session.aimKey !== key) return
        previewLayout(compute())
      }, REORDER_DEBOUNCE_MS)
    }
    if (intent.kind === 'folder-reorder') {
      schedulePreview(() => reorderFolderApp(session.baseEntries, intent.folderId, session.sourceId, intent.targetId, intent.position))
    } else if (intent.kind === 'desktop-insert' && (!session.fromFolder || outside)) {
      schedulePreview(() => insertDesktopEntry(session.baseEntries, session.sourceId, intent.targetId, intent.position))
    } else if (intent.kind === 'desktop-swap' && (!session.fromFolder || outside)) {
      schedulePreview(() => dropDesktopEntry(session.baseEntries, session.sourceId, intent.targetId, false))
    } else if (entriesRef.current !== session.baseEntries) {
      previewLayout(session.baseEntries)
    }
    if (intent.kind === 'desktop-merge') navigator.vibrate?.(10)
    return true
  }

  const startAutoScroll = (session: Session) => {
    if (session.autoScrollFrame !== undefined) window.cancelAnimationFrame(session.autoScrollFrame)
    const tick = () => {
      if (sessionRef.current !== session || session.phase !== 'dragging') return
      const view = session.scrollEl
      if (view && (!session.fromFolder || session.outside)) {
        const rect = view.getBoundingClientRect()
        const edge = Math.min(SCROLL_EDGE, rect.height / 3)
        const speed = session.y < rect.top + edge
          ? -Math.ceil(((rect.top + edge - session.y) / edge) * SCROLL_MAX_STEP)
          : session.y > rect.bottom - edge
            ? Math.ceil(((session.y - (rect.bottom - edge)) / edge) * SCROLL_MAX_STEP)
            : 0
        if (speed !== 0) {
          const before = view.scrollTop
          view.scrollTop = before + speed
          const delta = view.scrollTop - before
          if (delta !== 0) {
            session.cells = session.cells.map((cell) => ({ ...cell, top: cell.top - delta, bottom: cell.bottom - delta }))
            if (applyAim(session, session.x, session.y)) setDrag(toView(session))
          }
        }
      }
      session.autoScrollFrame = window.requestAnimationFrame(tick)
    }
    session.autoScrollFrame = window.requestAnimationFrame(tick)
  }

  const enterDragging = (session: Session) => {
    if (session.liftTimer !== undefined) { window.clearTimeout(session.liftTimer); session.liftTimer = undefined }
    if (session.menuTimer !== undefined) { window.clearTimeout(session.menuTimer); session.menuTimer = undefined }
    if (session.phase === 'menu') setActions(undefined)
    if (!session.cells.length) captureGeometry(session)
    session.phase = 'dragging'
    applyAim(session, session.x, session.y)
    setDrag(toView(session))
    paintGhost()
    startAutoScroll(session)
  }

  const shieldDrawerTouch = (event: ReactTouchEvent<HTMLButtonElement>) => {
    const phase = sessionRef.current?.phase
    if (phase === 'lifted' || phase === 'dragging' || phase === 'menu') event.stopPropagation()
  }

  const start = (event: ReactPointerEvent<HTMLButtonElement>, entry: { id: string; kind: EntryKind }, fromFolder = false) => {
    if (query || event.button !== 0 || !entry) return
    const drawer = drawerRef.current?.getBoundingClientRect()
    const icon = event.currentTarget.querySelector<HTMLElement>('.app-icon-wrap')
    const iconRect = icon?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect()
    const session: Session = {
      pointerId: event.pointerId,
      phase: 'pressing',
      sourceId: entry.id,
      sourceKind: entry.kind,
      fromFolder,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      grabX: event.clientX - iconRect.left - iconRect.width / 2,
      grabY: event.clientY - iconRect.top - iconRect.height / 2,
      originLeft: drawer?.left ?? 0,
      originTop: drawer?.top ?? 0,
      outside: false,
      intent: { kind: 'none' },
      aimKey: 'none',
      element: event.currentTarget,
      baseEntries: entriesRef.current,
      cells: [],
      folderCells: [],
    }
    sessionRef.current = session

    if (event.pointerType !== 'mouse') {
      session.liftTimer = window.setTimeout(() => {
        session.liftTimer = undefined
        if (sessionRef.current !== session || session.phase !== 'pressing') return
        captureGeometry(session)
        session.phase = 'lifted'
        setDrag(toView(session))
        paintGhost()
        navigator.vibrate?.(8)
      }, LIFT_HOLD_MS)

      if (rowsRef.current.some((row) => row.id === entry.id)) {
        session.menuTimer = window.setTimeout(() => {
          session.menuTimer = undefined
          if (sessionRef.current !== session || (session.phase !== 'pressing' && session.phase !== 'lifted')) return
          const rect = session.element.getBoundingClientRect()
          const host = drawerRef.current?.getBoundingClientRect()
          const anchor = host ? contextMenuAnchor(rect, host) : undefined
          if (!anchor) return
          session.phase = 'menu'
          setDrag(undefined)
          setActions({ id: entry.id, anchor })
          onOpenFolder(undefined)
          navigator.vibrate?.(12)
        }, LONG_PRESS_MS)
      }
    }
  }

  const movePointer = (pointerId: number, clientX: number, clientY: number, pointerType: string) => {
    const session = sessionRef.current
    if (!session || session.pointerId !== pointerId) return
    session.x = clientX
    session.y = clientY
    const distance = Math.hypot(clientX - session.startX, clientY - session.startY)

    if (session.phase === 'pressing') {
      if (pointerType === 'mouse' && distance > 4) {
        enterDragging(session)
      } else if (distance > MOVE_SLOP) {
        clearSession(false)
      }
      return
    }

    if (session.phase === 'lifted') {
      if (distance > MOVE_SLOP) enterDragging(session)
      return
    }

    if (session.phase === 'menu') {
      if (distance > MENU_DRAG_SLOP) {
        session.fromFolder = false
        session.folderId = undefined
        enterDragging(session)
      }
      return
    }

    // phase === 'dragging'
    const changed = applyAim(session, clientX, clientY)
    paintGhost()
    if (changed) setDrag(toView(session))
  }

  const finish = (pointerId: number, clientX: number, clientY: number, cancelled = false) => {
    const session = sessionRef.current
    if (!session || session.pointerId !== pointerId) return

    if (session.phase === 'menu') {
      swallowNextClick()
      clearSession(false)
      return
    }

    if (session.phase === 'lifted' || session.phase === 'dragging') swallowNextClick()

    const shouldCloseFolder = !cancelled && session.phase === 'dragging' && session.fromFolder && session.outside
    if (!cancelled && session.phase === 'dragging') {
      applyAim(session, clientX, clientY)
      const { intent, baseEntries, sourceId } = session
      const ghostRect = ghostRef.current?.getBoundingClientRect()
      let next = baseEntries
      if (intent.kind === 'folder-reorder') {
        next = reorderFolderApp(baseEntries, intent.folderId, sourceId, intent.targetId, intent.position)
      } else if (intent.kind === 'desktop-slot') {
        next = moveDesktopToSlot(baseEntries, sourceId, intent.slot)
      } else if (intent.kind === 'desktop-insert') {
        next = insertDesktopEntry(baseEntries, sourceId, intent.targetId, intent.position)
      } else if (intent.kind === 'desktop-merge') {
        next = dropDesktopEntry(baseEntries, sourceId, intent.targetId, true)
      } else if (intent.kind === 'desktop-swap') {
        next = dropDesktopEntry(baseEntries, sourceId, intent.targetId, false)
      }
      commit(next, ghostRect, intent.kind === 'desktop-merge' ? undefined : sourceId)
      if (next !== baseEntries) navigator.vibrate?.(7)
    }

    clearSession(cancelled)
    if (cancelled) window.setTimeout(settleAllTiles, 0)
    if (shouldCloseFolder) onOpenFolder(undefined)
  }

  useEffect(() => {
    moveRef.current = movePointer
    finishRef.current = finish
  })

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const phase = sessionRef.current?.phase
      if (phase === 'lifted' || phase === 'dragging' || phase === 'menu') event.preventDefault()
      moveRef.current(event.pointerId, event.clientX, event.clientY, event.pointerType)
    }
    const onUp = (event: PointerEvent) => finishRef.current(event.pointerId, event.clientX, event.clientY)
    const onCancel = (event: PointerEvent) => finishRef.current(event.pointerId, event.clientX, event.clientY, true)
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
    }
  }, [])

  return { drag, start, shieldDrawerTouch, ghostRef }
}
