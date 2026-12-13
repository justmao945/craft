import type { DesktopEntry } from '../appDesktop'
import type { DesktopDragIntent, DropCell, EntryKind } from '../desktopGeometry'

export const LIFT_HOLD_MS = 220
export const LONG_PRESS_MS = 600
export const REORDER_DEBOUNCE_MS = 120
export const MOVE_SLOP = 8
export const MENU_DRAG_SLOP = 12
export const SCROLL_EDGE = 78
export const SCROLL_MAX_STEP = 13

export type DragPhase = 'pressing' | 'lifted' | 'menu' | 'dragging'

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

export interface Session {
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
  /** A desktop insert/swap preview has applied; merging is disabled for this gesture. */
  mergeLocked: boolean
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

export function toView(session: Session): DragView {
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

export function intentKey(intent: DragIntent, outside: boolean): string {
  switch (intent.kind) {
    case 'none': return outside ? 'outside:none' : 'none'
    case 'folder-reorder': return `folder:${intent.targetId}:${intent.position}`
    case 'desktop-slot': return `slot:${intent.slot}`
    case 'desktop-insert': return `insert:${intent.targetId}:${intent.position}`
    case 'desktop-merge': return `merge:${intent.targetId}`
    case 'desktop-swap': return `swap:${intent.targetId}`
  }
}
