/** Sparse home-screen entries. Slot numbers are stable across restarts; empty slots are meaningful.
 *  Store and Settings are ordinary movable icons ('system'), but never folder members. */
export type DesktopEntry =
  | { id: string; kind: 'app'; slot: number }
  | { id: 'store' | 'settings'; kind: 'system'; slot: number }
  | { id: string; kind: 'folder'; slot: number; name: string; appIds: string[] }

export const DESKTOP_COLUMNS = 4
export const DESKTOP_LAYOUT_KEY = 'appDesktop.v3'

export interface DesktopApp {
  id: string
}

const SYSTEM_IDS = ['store', 'settings'] as const
type SystemId = (typeof SYSTEM_IDS)[number]

function firstFreeSlot(entries: DesktopEntry[], occupied = new Set(entries.map((entry) => entry.slot))): number {
  let slot = 0
  while (occupied.has(slot)) slot++
  return slot
}

function bySlot(a: DesktopEntry, b: DesktopEntry): number {
  return a.slot - b.slot
}

/** Migrates compact and pre-system-icon layouts, drops deleted Apps, repairs collisions and fills
 *  new Apps into gaps. Before system icons existed the Store led the grid and Settings trailed it, so
 *  existing entries shift one cell right and Settings takes the last cell of the visible grid. */
export function normalizeDesktop(value: unknown, apps: DesktopApp[], capacity = 3): DesktopEntry[] {
  const available = new Set(apps.map((app) => app.id))
  const used = new Set<string>()
  const occupied = new Set<number>()
  const result: DesktopEntry[] = []
  const takeSlot = (candidate: unknown): number => {
    const requested = typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 0 && !occupied.has(candidate)
      ? candidate : firstFreeSlot(result, occupied)
    occupied.add(requested)
    return requested
  }
  const isSystemId = (id: string): id is SystemId => SYSTEM_IDS.includes(id as SystemId)
  const makeEntry = (id: string, slot: number): DesktopEntry =>
    isSystemId(id) ? { id, kind: 'system', slot } : { id, kind: 'app', slot }
  const saved = Array.isArray(value) ? value : []
  const legacy = !saved.some((item) => !!item && typeof item === 'object' && 'kind' in item && item.kind === 'system')
  const items: unknown[] = legacy
    ? [
      { id: 'store', kind: 'system', slot: 0 },
      ...saved.map((item) => item && typeof item === 'object' && 'slot' in item && typeof item.slot === 'number'
        ? { ...item, slot: item.slot + 1 } : item),
      { id: 'settings', kind: 'system', slot: Math.max(10, capacity * DESKTOP_COLUMNS) - 1 },
    ]
    : saved
  for (const item of items) {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || used.has(item.id)) continue
    const id = item.id
    const kind = 'kind' in item ? item.kind : undefined
    const savedSlot = 'slot' in item ? item.slot : undefined
    if (kind === 'system' && SYSTEM_IDS.includes(id as SystemId)) {
      used.add(id)
      result.push({ id: id as SystemId, kind: 'system', slot: takeSlot(savedSlot) })
    } else if (kind === 'app' && available.has(id)) {
      used.add(id)
      result.push({ id, kind: 'app', slot: takeSlot(savedSlot) })
    } else if (kind === 'folder') {
      const savedIds = 'appIds' in item ? item.appIds : undefined
      const appIds = Array.isArray(savedIds)
        ? savedIds.filter((appId): appId is string => typeof appId === 'string' && (available.has(appId) || isSystemId(appId)) && !used.has(appId))
        : []
      const uniqueIds = [...new Set(appIds)]
      if (!uniqueIds.length) continue
      uniqueIds.forEach((appId) => used.add(appId))
      const slot = takeSlot(savedSlot)
      if (uniqueIds.length === 1) {
        result.push(makeEntry(uniqueIds[0], slot))
      } else {
        const name = 'name' in item && typeof item.name === 'string' ? item.name : ''
        result.push({ id, kind: 'folder', name, appIds: uniqueIds, slot })
      }
    }
  }
  for (const id of SYSTEM_IDS) {
    if (!used.has(id)) result.push({ id, kind: 'system', slot: takeSlot(undefined) })
  }
  for (const app of apps) {
    if (!used.has(app.id)) result.push({ id: app.id, kind: 'app', slot: takeSlot(undefined) })
  }
  return result.sort(bySlot)
}

function isSystemId(id: string): id is SystemId {
  return SYSTEM_IDS.includes(id as SystemId)
}

function makeSingleEntry(id: string, slot: number): DesktopEntry {
  return isSystemId(id) ? { id, kind: 'system', slot } : { id, kind: 'app', slot }
}

function withoutApp(entries: DesktopEntry[], appId: string): DesktopEntry[] {
  return entries.flatMap((entry): DesktopEntry[] => {
    if (entry.kind === 'system' || entry.kind === 'app') return entry.id === appId ? [] : [entry]
    const appIds = entry.appIds.filter((id) => id !== appId)
    if (appIds.length === entry.appIds.length) return [entry]
    if (appIds.length === 1) return [makeSingleEntry(appIds[0], entry.slot)]
    return appIds.length ? [{ ...entry, appIds }] : []
  })
}

/** Merges icons into a folder or swaps two top-level slots. System icons behave identically to apps. */
export function dropDesktopEntry(entries: DesktopEntry[], sourceId: string, targetId: string, merge: boolean): DesktopEntry[] {
  if (sourceId === targetId) return entries
  const source = entries.find((entry) => entry.id === sourceId)
  const target = entries.find((entry) => entry.id === targetId)
  const nested = !source && entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))
  if (!target || (!source && !nested) || (merge && source?.kind === 'folder')) return entries
  const sourceItemId = source?.id ?? sourceId

  if (merge && (target.kind === 'app' || target.kind === 'system')) {
    return withoutApp(entries, sourceItemId).map((entry): DesktopEntry => entry.id === targetId ? {
      id: `folder-${Date.now().toString(36)}`, kind: 'folder', name: '', appIds: [targetId, sourceItemId], slot: target.slot,
    } : entry).sort(bySlot)
  }
  if (merge && target.kind === 'folder') {
    if (target.appIds.includes(sourceItemId)) return entries
    return withoutApp(entries, sourceItemId).map((entry): DesktopEntry => entry.id === targetId && entry.kind === 'folder'
      ? { ...entry, appIds: [...entry.appIds, sourceItemId] }
      : entry).sort(bySlot)
  }
  if (source) {
    return entries.map((entry): DesktopEntry => {
      if (entry.id === sourceId) return { ...entry, slot: target.slot }
      if (entry.id === targetId) return { ...entry, slot: source.slot }
      return entry
    }).sort(bySlot)
  }
  const remaining = withoutApp(entries, sourceItemId)
  const displacedSlot = firstFreeSlot(remaining)
  const moved = makeSingleEntry(sourceItemId, target.slot)
  return [...remaining.map((entry): DesktopEntry => entry.id === targetId ? { ...entry, slot: displacedSlot } : entry), moved].sort(bySlot)
}

/** Puts any top-level icon or folder member into an empty grid cell, preserving every other gap. */
export function moveDesktopToSlot(entries: DesktopEntry[], sourceId: string, slot: number): DesktopEntry[] {
  if (!Number.isInteger(slot) || slot < 0 || entries.some((entry) => entry.slot === slot && entry.id !== sourceId)) return entries
  const source = entries.find((entry) => entry.id === sourceId)
  if (source) return source.slot === slot ? entries : entries.map((entry) => entry.id === sourceId ? { ...entry, slot } : entry).sort(bySlot)
  if (!entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))) return entries
  return [...withoutApp(entries, sourceId), makeSingleEntry(sourceId, slot)].sort(bySlot)
}

export type DesktopInsertPosition = 'before' | 'after'

/** Inserts an icon before/after a target moving at most 1 other icon:
 *  1. If the adjacent slot on the requested side is empty, place there (0 displaced).
 *  2. If placing at `desired` only needs shifting 1 icon to `desired + 1`, shift that single icon.
 *  3. Otherwise (would displace >1 icon), fall back to swapping source and target only. */
export function insertDesktopEntry(entries: DesktopEntry[], sourceId: string, targetId: string, position: DesktopInsertPosition): DesktopEntry[] {
  if (sourceId === targetId) return entries
  const target = entries.find((entry) => entry.id === targetId)
  if (!target) return entries
  const existing = entries.find((entry) => entry.id === sourceId)
  const nested = !existing && entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))
  if (!existing && !nested) return entries

  const remaining = (nested ? withoutApp(entries, sourceId) : entries.filter((entry) => entry.id !== sourceId))
  const bySlotMap = new Map(remaining.map((entry) => [entry.slot, entry]))
  const makeSource = (slot: number): DesktopEntry => existing ? { ...existing, slot } : makeSingleEntry(sourceId, slot)

  const adjacent = position === 'before' ? target.slot - 1 : target.slot + 1
  if (adjacent >= 0 && !bySlotMap.has(adjacent)) {
    return [...remaining, makeSource(adjacent)].sort(bySlot)
  }

  const desired = position === 'before' ? target.slot : target.slot + 1
  if (!bySlotMap.has(desired)) {
    return [...remaining, makeSource(desired)].sort(bySlot)
  }

  // Allow shifting at most 1 icon right (desired -> desired + 1)
  if (!bySlotMap.has(desired + 1)) {
    const shifted = remaining.map((entry): DesktopEntry =>
      entry.slot === desired ? { ...entry, slot: desired + 1 } : entry)
    return [...shifted, makeSource(desired)].sort(bySlot)
  }

  // Or shifting at most 1 icon left (desired - 1 -> desired - 2 when inserting before)
  if (desired >= 2 && !bySlotMap.has(desired - 2) && bySlotMap.has(desired - 1)) {
    const shifted = remaining.map((entry): DesktopEntry =>
      entry.slot === desired - 1 ? { ...entry, slot: desired - 2 } : entry)
    return [...shifted, makeSource(desired - 1)].sort(bySlot)
  }

  return dropDesktopEntry(entries, sourceId, targetId, false)
}

/** Reorders an app inside its folder before/after another member. */
export function reorderFolderApp(
  entries: DesktopEntry[],
  folderId: string,
  sourceId: string,
  targetId: string,
  position: DesktopInsertPosition,
): DesktopEntry[] {
  if (sourceId === targetId) return entries
  return entries.map((entry): DesktopEntry => {
    if (entry.kind !== 'folder' || entry.id !== folderId) return entry
    if (!entry.appIds.includes(sourceId) || !entry.appIds.includes(targetId)) return entry
    const remaining = entry.appIds.filter((id) => id !== sourceId)
    const targetIndex = remaining.indexOf(targetId)
    if (targetIndex < 0) return entry
    remaining.splice(targetIndex + (position === 'after' ? 1 : 0), 0, sourceId)
    return { ...entry, appIds: remaining }
  })
}
