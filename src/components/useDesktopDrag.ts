import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react'
import type { TouchEvent as ReactTouchEvent, PointerEvent as ReactPointerEvent } from 'react'
import { appSettings } from '../native'
import { DESKTOP_LAYOUT_KEY, dropDesktopEntry, insertDesktopEntry, moveDesktopToSlot } from '../appDesktop'
import type { DesktopEntry, DesktopInsertPosition } from '../appDesktop'
import { contextMenuAnchor, findDropCell, pointInside } from '../desktopGeometry'
import type { DropCell, EntryKind, MenuAnchor } from '../desktopGeometry'
import type { DrawerRow } from './Drawer'

const MERGE_DWELL_MS = 420
const LIFT_HOLD_MS = 240
const LONG_PRESS_MS = 640
/** A held finger jittering less than this is not a move. */
const MOVE_SLOP = 8
/** Auto-scroll begins this close to an edge and steps at most this many pixels per frame. */
const SCROLL_EDGE = 78
const SCROLL_MAX_STEP = 13

interface ActiveDrag {
  pointerId: number
  sourceId: string
  sourceKind: EntryKind
  startX: number
  startY: number
  x: number
  y: number
  /** Offset from the finger to the icon's visual centre, so lifting never makes the icon jump. */
  grabX: number
  grabY: number
  originLeft: number
  originTop: number
  scrollEl?: HTMLElement
  scrollTop: number
  autoScrollFrame?: number
  targetId?: string
  targetSlot?: number
  insertPosition?: DesktopInsertPosition
  /** A centre drop swaps unless merge dwell completed; it never moves the target during the gesture. */
  merge: boolean
  mergeReady: boolean
  aimKey?: string
  dragTimer?: number
  dwellTimer?: number
  menuTimer?: number
  moved: boolean
  menuShown: boolean
  fromFolder: boolean
  /** The pointer has left the folder sheet, which fades to reveal the desktop behind it. */
  outside: boolean
  active: boolean
  element: HTMLElement
  baseEntries: DesktopEntry[]
  previewEntries: DesktopEntry[]
  cells: DropCell[]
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

/** Phone-style icon drag: a 240ms lift, instant tracking, live swap previews, edge scroll and a separate menu hold. */
export function useDesktopDrag({
  entries, setEntries, entriesRef, rows, query, openFolderId, drawerRef, gridRef, folderRef, setActions, onOpenFolder, swallowNextClick,
}: UseDesktopDragOptions) {
  const [drag, setDrag] = useState<ActiveDrag>()
  const rowsRef = useRef(rows)
  const pending = useRef<ActiveDrag | undefined>(undefined)
  const ghostRef = useRef<HTMLDivElement>(null)
  const flipRects = useRef<Map<string, DOMRect> | null>(null)
  const moveRef = useRef<(pointerId: number, x: number, y: number, kind: string) => void>(() => {})
  const finishRef = useRef<(pointerId: number, x: number, y: number, cancelled?: boolean) => void>(() => {})

  useEffect(() => { rowsRef.current = rows }, [rows])

  /** Snapshot visible tile positions before a preview reorder, so every icon can glide to its new slot. */
  const captureTiles = () => {
    const grid = gridRef.current
    if (!grid) return
    const rects = new Map<string, DOMRect>()
    for (const child of Array.from(grid.children) as HTMLElement[]) {
      const id = child.dataset.desktopEntry
      if (!id) continue
      rects.set(id, child.getBoundingClientRect())
      child.getAnimations().forEach((animation) => animation.cancel())
    }
    flipRects.current = rects
  }

  const preview = (next: DesktopEntry[]) => {
    if (next === entriesRef.current) return
    captureTiles()
    entriesRef.current = next
    setEntries(next)
  }

  /** Drops are final: never leave a paused WAAPI reflow holding tiles away from their slots. */
  const settleTiles = () => {
    const grid = gridRef.current
    if (!grid) return
    for (const child of Array.from(grid.children) as HTMLElement[]) {
      child.getAnimations().forEach((animation) => {
        try { animation.finish() } catch { animation.cancel() }
      })
    }
  }

  const commit = (next: DesktopEntry[]) => {
    if (next !== entriesRef.current) captureTiles()
    entriesRef.current = next
    setEntries(next)
    void appSettings.set(DESKTOP_LAYOUT_KEY, next).catch(() => {})
  }

  const clearDrag = (restore = false) => {
    const current = pending.current
    if (current?.autoScrollFrame !== undefined) window.cancelAnimationFrame(current.autoScrollFrame)
    if (current?.dragTimer !== undefined) window.clearTimeout(current.dragTimer)
    if (current?.dwellTimer !== undefined) window.clearTimeout(current.dwellTimer)
    if (current?.menuTimer !== undefined) window.clearTimeout(current.menuTimer)
    if (restore && current?.active) preview(current.baseEntries)
    pending.current = undefined
    setDrag(undefined)
  }

  useEffect(() => () => {
    const current = pending.current
    if (current?.autoScrollFrame !== undefined) window.cancelAnimationFrame(current.autoScrollFrame)
    if (current?.dragTimer !== undefined) window.clearTimeout(current.dragTimer)
    if (current?.dwellTimer !== undefined) window.clearTimeout(current.dwellTimer)
    if (current?.menuTimer !== undefined) window.clearTimeout(current.menuTimer)
  }, [])

  // Chrome decides when a touch starts whether its moves may be cancelled, and cancels the pointer as
  // soon as a vertical pan begins. The listeners must exist before the gesture, not when it activates.
  useLayoutEffect(() => {
    const targets = [gridRef.current, folderRef.current]
    const shield = (event: TouchEvent) => { if (pending.current?.active) event.preventDefault() }
    for (const element of targets) element?.addEventListener('touchmove', shield, { passive: false })
    return () => { for (const element of targets) element?.removeEventListener('touchmove', shield) }
  }, [openFolderId, gridRef, folderRef])

  const paintGhost = () => {
    const current = pending.current
    const ghost = ghostRef.current
    if (!current || !ghost) return
    const scale = current.mergeReady && current.merge ? .78 : 1.16
    ghost.style.transform = `translate3d(${current.x - current.grabX - current.originLeft}px, ${current.y - current.grabY - current.originTop}px, 0) translate(-50%, -50%) scale(${scale})`
  }
  const updateGhost = () => { paintGhost() }
  useLayoutEffect(() => { paintGhost() }, [drag?.active])

  // A live preview is committed before paint, then each moved tile animates from its previous
  // on-screen position. WAAPI leaves no inline styles, so no offset survives the gesture.
  useLayoutEffect(() => {
    const before = flipRects.current
    flipRects.current = null
    const grid = gridRef.current
    if (!before || !grid) return
    for (const child of Array.from(grid.children) as HTMLElement[]) {
      const id = child.dataset.desktopEntry
      const previous = id ? before.get(id) : undefined
      if (!previous) continue
      const now = child.getBoundingClientRect()
      const dx = previous.left - now.left
      const dy = previous.top - now.top
      if (Math.abs(dx) < .5 && Math.abs(dy) < .5) continue
      child.animate([
        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ], { duration: 190, easing: 'cubic-bezier(.2, .85, .25, 1)' })
    }
  }, [entries, gridRef])

  const activate = (current: ActiveDrag) => {
    if (pending.current !== current) return
    if (current.dragTimer !== undefined) window.clearTimeout(current.dragTimer)
    current.dragTimer = undefined
    current.active = true
    // Cell geometry and identities stay fixed for the whole gesture. Live insertion can then move
    // icons without making the hit target jump away from under the finger.
    current.cells = Array.from(gridRef.current?.children ?? []).flatMap((child) => {
      const element = child as HTMLElement
      if (element.dataset.desktopSlot === undefined) return []
      const rect = element.getBoundingClientRect()
      return [{ id: element.dataset.desktopEntry, kind: element.dataset.desktopKind as EntryKind | undefined,
        slot: Number(element.dataset.desktopSlot), left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }]
    })
    current.scrollEl = gridRef.current?.closest<HTMLElement>('.drawer-works') ?? undefined
    current.scrollTop = current.scrollEl?.scrollTop ?? 0
    setDrag({ ...current })
    startAutoScroll(current)
    navigator.vibrate?.(8)
  }

  const shieldDrawerTouch = (event: ReactTouchEvent<HTMLButtonElement>) => {
    if (pending.current?.active) event.stopPropagation()
  }

  const start = (event: ReactPointerEvent<HTMLButtonElement>, entry: { id: string; kind: EntryKind }, fromFolder = false) => {
    if (query || event.button !== 0 || !entry) return
    const drawer = drawerRef.current?.getBoundingClientRect()
    const baseEntries = entriesRef.current
    const icon = event.currentTarget.querySelector<HTMLElement>('.app-icon-wrap')
    const iconRect = icon?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect()
    const current: ActiveDrag = {
      pointerId: event.pointerId, sourceId: entry.id, sourceKind: entry.kind,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      grabX: event.clientX - iconRect.left - iconRect.width / 2,
      grabY: event.clientY - iconRect.top - iconRect.height / 2,
      originLeft: drawer?.left ?? 0, originTop: drawer?.top ?? 0,
      scrollTop: 0,
      merge: false, mergeReady: false, moved: false, menuShown: false, fromFolder, outside: false, active: false,
      element: event.currentTarget, baseEntries, previewEntries: baseEntries, cells: [],
    }
    pending.current = current
    if (event.pointerType !== 'mouse') {
      current.dragTimer = window.setTimeout(() => {
        current.dragTimer = undefined
        if (pending.current !== current || current.menuShown) return
        activate(current)
        aim(current, current.x, current.y)
        updateGhost()
      }, LIFT_HOLD_MS)
      if (rowsRef.current.some((row) => row.id === entry.id)) {
        current.menuTimer = window.setTimeout(() => {
          if (pending.current !== current || current.moved) return
          const rect = current.element.getBoundingClientRect()
          const drawer = drawerRef.current?.getBoundingClientRect()
          const anchor = drawer ? contextMenuAnchor(rect, drawer) : undefined
          if (!anchor) return
          current.active = false
          current.menuShown = true
          current.menuTimer = undefined
          if (current.autoScrollFrame !== undefined) window.cancelAnimationFrame(current.autoScrollFrame)
          preview(current.baseEntries)
          setDrag(undefined)
          setActions({ id: entry.id, anchor })
          onOpenFolder(undefined)
          navigator.vibrate?.(12)
        }, LONG_PRESS_MS)
      }
    }
  }

  /** Resolves a stable drop target and stages its visible result. Nothing is persisted until release. */
  const aim = (current: ActiveDrag, x: number, y: number) => {
    const target = findDropCell(current.cells, gridRef.current?.getBoundingClientRect().top ?? 0, x, y)
    const targetId = target?.id !== current.sourceId ? target?.id : undefined
    const targetKind = targetId ? target?.kind : undefined
    const members = folderRef.current?.querySelector<HTMLElement>('.folder-members')?.getBoundingClientRect()
    const inside = current.fromFolder && pointInside(members, x, y)
    current.targetId = undefined
    current.targetSlot = undefined
    current.insertPosition = undefined
    current.merge = false
    current.outside = current.fromFolder && !inside
    if (!inside && targetId && target && targetKind) {
      const centre = (target.left + target.right) / 2
      const central = Math.abs(x - centre) <= (target.right - target.left) * .32
      current.targetId = targetId
      current.merge = central && current.sourceKind === 'app' && (targetKind === 'app' || targetKind === 'folder')
      if (!central) current.insertPosition = x < centre ? 'before' : 'after'
    } else if (!inside && target) {
      current.targetSlot = target.slot
    }
    const key = inside ? 'inside' : current.targetId
      ? `${current.targetId}:${current.insertPosition ?? 'centre'}`
      : current.targetSlot !== undefined ? `slot:${current.targetSlot}` : 'outside'
    if (key === current.aimKey) return
    if (current.dwellTimer !== undefined) window.clearTimeout(current.dwellTimer)
    current.aimKey = key
    current.mergeReady = current.merge && targetKind === 'folder'
    const swapPreview = !current.fromFolder && current.targetId && !current.insertPosition && !current.mergeReady
    current.previewEntries = current.fromFolder ? current.baseEntries
      : current.insertPosition && current.targetId
        ? insertDesktopEntry(current.baseEntries, current.sourceId, current.targetId, current.insertPosition)
        : current.targetSlot !== undefined
          ? moveDesktopToSlot(current.baseEntries, current.sourceId, current.targetSlot)
          : swapPreview
            ? dropDesktopEntry(current.baseEntries, current.sourceId, current.targetId!, false)
            : current.baseEntries
    preview(current.previewEntries)
    if (current.merge && targetKind === 'app') {
      current.dwellTimer = window.setTimeout(() => {
        if (pending.current !== current || current.aimKey !== key || !current.merge) return
        current.mergeReady = true
        current.previewEntries = current.baseEntries
        preview(current.baseEntries)
        updateGhost()
        setDrag({ ...current })
        navigator.vibrate?.(12)
      }, MERGE_DWELL_MS)
    }
  }

  /** Drag near the visible edge to walk the installed-app list while the icon stays under the finger. */
  const startAutoScroll = (current: ActiveDrag) => {
    if (current.autoScrollFrame !== undefined) window.cancelAnimationFrame(current.autoScrollFrame)
    const tick = () => {
      if (pending.current !== current || !current.active || current.menuShown) return
      const view = current.scrollEl
      if (view) {
        const rect = view.getBoundingClientRect()
        const edge = Math.min(SCROLL_EDGE, rect.height / 3)
        const speed = current.y < rect.top + edge
          ? -Math.ceil(((rect.top + edge - current.y) / edge) * SCROLL_MAX_STEP)
          : current.y > rect.bottom - edge
            ? Math.ceil(((current.y - (rect.bottom - edge)) / edge) * SCROLL_MAX_STEP)
            : 0
        if (speed !== 0) {
          const before = view.scrollTop
          view.scrollTop = before + speed
          const delta = view.scrollTop - before
          if (delta !== 0) {
            current.scrollTop = view.scrollTop
            current.cells = current.cells.map((cell) => ({ ...cell, top: cell.top - delta, bottom: cell.bottom - delta }))
            const previousTarget = current.targetId
            const previousMergeReady = current.mergeReady
            const previousOutside = current.outside
            const previousAim = current.aimKey
            aim(current, current.x, current.y)
            if (current.aimKey !== previousAim) current.moved = true
            if (current.targetId !== previousTarget || current.mergeReady !== previousMergeReady || current.outside !== previousOutside) {
              setDrag({ ...current })
            }
          }
        }
      }
      current.autoScrollFrame = window.requestAnimationFrame(tick)
    }
    current.autoScrollFrame = window.requestAnimationFrame(tick)
  }

  const movePointer = (pointerId: number, clientX: number, clientY: number, pointerType: string) => {
    const current = pending.current
    if (!current || current.pointerId !== pointerId || current.menuShown) return
    current.x = clientX
    current.y = clientY
    const distance = Math.hypot(clientX - current.startX, clientY - current.startY)
    if (distance > MOVE_SLOP) {
      current.moved = true
      if (current.menuTimer !== undefined) window.clearTimeout(current.menuTimer)
    }
    if (!current.active) {
      if (pointerType !== 'mouse' || distance <= 4) return
      activate(current)
    }
    const previousTarget = current.targetId
    const previousMergeReady = current.mergeReady
    const previousOutside = current.outside
    aim(current, clientX, clientY)
    updateGhost()
    // Empty cells and folder-internal aiming need only the direct ghost/frame writes.
    if (current.targetId !== previousTarget || current.mergeReady !== previousMergeReady || current.outside !== previousOutside) setDrag({ ...current })
  }

  const finish = (pointerId: number, clientX: number, clientY: number, cancelled = false) => {
    const current = pending.current
    if (!current || current.pointerId !== pointerId) return
    if (current.menuShown) {
      swallowNextClick()
      clearDrag()
      return
    }
    if (current.moved || current.active) swallowNextClick()
    if (!cancelled && current.active) {
      // Browsers may merge the last moves into the release, so the drop is resolved from its final position.
      aim(current, clientX, clientY)
      if (Math.hypot(clientX - current.startX, clientY - current.startY) > MOVE_SLOP) {
        let next = current.insertPosition && current.targetId
          ? insertDesktopEntry(current.baseEntries, current.sourceId, current.targetId, current.insertPosition)
          : current.targetSlot !== undefined
            ? moveDesktopToSlot(current.baseEntries, current.sourceId, current.targetSlot)
            : current.baseEntries
        if (current.targetId && !current.insertPosition) {
          next = dropDesktopEntry(current.baseEntries, current.sourceId, current.targetId, current.merge && current.mergeReady)
        }
        commit(next)
        navigator.vibrate?.(7)
      }
    }
    clearDrag(cancelled)
    window.setTimeout(settleTiles, 0)
    // A member released inside its sheet stays in the folder; one dragged out of it closes the folder.
    if (!cancelled && current.active && current.fromFolder && current.outside) onOpenFolder(undefined)
  }

  useEffect(() => {
    moveRef.current = movePointer
    finishRef.current = finish
  })

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (pending.current?.active) event.preventDefault()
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
