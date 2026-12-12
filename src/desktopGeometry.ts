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
