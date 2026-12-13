export type EntryKind = 'app' | 'folder' | 'system'

export interface DropCell {
  id?: string
  kind?: EntryKind
  slot: number
  left: number
  right: number
  top: number
  bottom: number
}

export interface MenuAnchor {
  left: number
  top: number
  placement: 'above' | 'below'
  iconLeft: number
  iconTop: number
}

/** Stable hit testing against the cell geometry captured when the drag began. */
export function findDropCell(cells: DropCell[], gridTop: number, x: number, y: number): DropCell | undefined {
  if (y < gridTop) return undefined
  let nearest: DropCell | undefined
  let nearestDistance = Infinity
  for (const cell of cells) {
    const distance = Math.hypot(Math.max(cell.left - x, x - cell.right, 0), Math.max(cell.top - y, y - cell.bottom, 0))
    if (distance < nearestDistance) { nearestDistance = distance; nearest = cell }
  }
  return nearest
}

export function pointInside(rect: DOMRect | undefined, x: number, y: number): boolean {
  return !!rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/** Places a phone-style app menu under the pressed tile, opening upward when room is short. */
export function contextMenuAnchor(tile: DOMRect, drawer: DOMRect): MenuAnchor {
  const above = tile.top - drawer.top >= 330
  const width = Math.min(204, drawer.width - 16)
  const iconLeft = Math.max(8, Math.min(drawer.width - width - 8, tile.left - drawer.left))
  return {
    left: iconLeft,
    top: (above ? tile.top : tile.bottom) - drawer.top + (above ? -10 : 12),
    placement: above ? 'above' : 'below',
    iconLeft: tile.left - drawer.left,
    iconTop: tile.top - drawer.top,
  }
}

export type DesktopDragIntent =
  | { kind: 'none' }
  | { kind: 'folder-reorder'; folderId: string; targetId: string; position: 'before' | 'after' }
  | { kind: 'desktop-slot'; slot: number }
  | { kind: 'desktop-insert'; targetId: string; position: 'before' | 'after' }
  | { kind: 'desktop-merge'; targetId: string }
  | { kind: 'desktop-swap'; targetId: string }

export interface ResolveIntentInput {
  sourceId: string
  sourceKind: EntryKind
  fromFolder: boolean
  exitedFolder: boolean
  prevIntent?: DesktopDragIntent
  folderId?: string
  folderRect?: { left: number; right: number; top: number; bottom: number }
  folderCells: DropCell[]
  desktopCells: DropCell[]
  desktopTop: number
  x: number
  y: number
}

/** Pure, deterministic intent resolver with hysteresis:
 *  - Once a folder member exits folderRect, exitedFolder latches true for the rest of the gesture.
 *  - Entering a desktop icon from its edge locks insert/swap while inside that cell (never snaps back to merge).
 *  - Entering the centre 44% of an app/folder triggers merge with a wider 56% exit hysteresis band. */
export function resolveDesktopIntent(input: ResolveIntentInput): { exitedFolder: boolean; intent: DesktopDragIntent } {
  const insideRect = !!input.folderRect && input.x >= input.folderRect.left && input.x <= input.folderRect.right
    && input.y >= input.folderRect.top && input.y <= input.folderRect.bottom
  const exitedFolder = input.fromFolder ? (input.exitedFolder || !insideRect) : false
  const insideFolder = input.fromFolder && !exitedFolder

  if (insideFolder && input.folderId) {
    const target = findDropCell(input.folderCells, input.folderRect?.top ?? 0, input.x, input.y)
    if (target?.id && target.id !== input.sourceId) {
      const centre = (target.left + target.right) / 2
      return {
        exitedFolder: false,
        intent: { kind: 'folder-reorder', folderId: input.folderId, targetId: target.id, position: input.x < centre ? 'before' : 'after' },
      }
    }
    return { exitedFolder: false, intent: { kind: 'none' } }
  }

  const target = findDropCell(input.desktopCells, input.desktopTop, input.x, input.y)
  if (!target) return { exitedFolder, intent: { kind: 'none' } }
  if (!target.id || target.id === input.sourceId) {
    return { exitedFolder, intent: target.id ? { kind: 'none' } : { kind: 'desktop-slot', slot: target.slot } }
  }

  const width = Math.max(1, target.right - target.left)
  const centre = (target.left + target.right) / 2
  const offsetRatio = Math.abs(input.x - centre) / width
  const position: 'before' | 'after' = input.x < centre ? 'before' : 'after'
  const prev = input.prevIntent
  const mergeable = input.sourceKind === 'app' && (target.kind === 'app' || target.kind === 'folder')

  // If already inserting/swapping on this same cell, stay locked and never snap back to merge.
  if (prev && (prev.kind === 'desktop-insert' || prev.kind === 'desktop-swap') && prev.targetId === target.id) {
    return { exitedFolder, intent: prev.kind === 'desktop-insert' ? { kind: 'desktop-insert', targetId: target.id, position } : prev }
  }

  // Merge hysteresis: enter within ±22% of centre, stay merged until beyond ±28%.
  if (mergeable) {
    const alreadyMerging = prev?.kind === 'desktop-merge' && prev.targetId === target.id
    if (offsetRatio <= (alreadyMerging ? .28 : .22)) {
      return { exitedFolder, intent: { kind: 'desktop-merge', targetId: target.id } }
    }
    return { exitedFolder, intent: { kind: 'desktop-insert', targetId: target.id, position } }
  }

  // Non-mergeable pairs (system icons or dragging a folder): clean two-icon swap.
  return { exitedFolder, intent: { kind: 'desktop-swap', targetId: target.id } }
}
