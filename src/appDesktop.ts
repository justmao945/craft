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
        ? savedIds.filter((appId): appId is string => typeof appId === 'string' && available.has(appId) && !used.has(appId))
        : []
      const uniqueIds = [...new Set(appIds)]
      if (!uniqueIds.length) continue
      uniqueIds.forEach((appId) => used.add(appId))
      const slot = takeSlot(savedSlot)
      if (uniqueIds.length === 1) {
        result.push({ id: uniqueIds[0], kind: 'app', slot })
      } else {
        used.add(id)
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

function withoutApp(entries: DesktopEntry[], appId: string): DesktopEntry[] {
  return entries.flatMap((entry): DesktopEntry[] => {
    if (entry.kind === 'system') return [entry]
    if (entry.kind === 'app') return entry.id === appId ? [] : [entry]
    const appIds = entry.appIds.filter((id) => id !== appId)
    if (appIds.length === entry.appIds.length) return [entry]
    if (appIds.length === 1) return [{ id: appIds[0], kind: 'app', slot: entry.slot }]
    return appIds.length ? [{ ...entry, appIds }] : []
  })
}

/** A quick drop swaps occupied slots; merging into a folder is decided by the caller after a dwell. */
export function dropDesktopEntry(entries: DesktopEntry[], sourceId: string, targetId: string, merge: boolean): DesktopEntry[] {
  if (sourceId === targetId) return entries
  const source = entries.find((entry) => entry.id === sourceId)
  const target = entries.find((entry) => entry.id === targetId)
  const nested = !source && entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))
  if (!target || (!source && !nested) || (merge && source?.kind === 'folder')) return entries
  const sourceAppId = source?.kind === 'app' ? source.id : sourceId

  if (merge && target.kind === 'app') {
    return withoutApp(entries, sourceAppId).map((entry): DesktopEntry => entry.id === targetId ? {
      id: `folder-${Date.now().toString(36)}`, kind: 'folder', name: '', appIds: [targetId, sourceAppId], slot: target.slot,
    } : entry).sort(bySlot)
  }
  if (merge && target.kind === 'folder') {
    if (target.appIds.includes(sourceAppId)) return entries
    return withoutApp(entries, sourceAppId).map((entry): DesktopEntry => entry.id === targetId && entry.kind === 'folder'
      ? { ...entry, appIds: [...entry.appIds, sourceAppId] }
      : entry).sort(bySlot)
  }
  if (source) {
    return entries.map((entry): DesktopEntry => {
      if (entry.id === sourceId) return { ...entry, slot: target.slot }
      if (entry.id === targetId) return { ...entry, slot: source.slot }
      return entry
    }).sort(bySlot)
  }
  const remaining = withoutApp(entries, sourceAppId)
  const displacedSlot = firstFreeSlot(remaining)
  const moved: DesktopEntry = { id: sourceAppId, kind: 'app', slot: target.slot }
  return [...remaining.map((entry): DesktopEntry => entry.id === targetId ? { ...entry, slot: displacedSlot } : entry), moved].sort(bySlot)
}

/** Puts any top-level icon or folder member into an empty grid cell, preserving every other gap. */
export function moveDesktopToSlot(entries: DesktopEntry[], sourceId: string, slot: number): DesktopEntry[] {
  if (!Number.isInteger(slot) || slot < 0 || entries.some((entry) => entry.slot === slot && entry.id !== sourceId)) return entries
  const source = entries.find((entry) => entry.id === sourceId)
  if (source) return source.slot === slot ? entries : entries.map((entry) => entry.id === sourceId ? { ...entry, slot } : entry).sort(bySlot)
  if (!entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))) return entries
  const moved: DesktopEntry = { id: sourceId, kind: 'app', slot }
  return [...withoutApp(entries, sourceId), moved].sort(bySlot)
}

export type DesktopInsertPosition = 'before' | 'after'

/** Inserts an icon before/after another top-level entry and shifts the entries between them.
 *  Existing empty slots stay empty; only the occupied positions participate in the reorder. */
export function insertDesktopEntry(entries: DesktopEntry[], sourceId: string, targetId: string, position: DesktopInsertPosition): DesktopEntry[] {
  if (sourceId === targetId) return entries
  const target = entries.find((entry) => entry.id === targetId)
  if (!target) return entries
  const existing = entries.find((entry) => entry.id === sourceId)
  const nested = !existing && entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))
  if (!existing && !nested) return entries
  const base = nested ? withoutApp(entries, sourceId) : entries
  const source: DesktopEntry = existing ?? { id: sourceId, kind: 'app', slot: target.slot }
  const slots = base.map((entry) => entry.slot)
  if (nested) slots.push(firstFreeSlot(base))
  slots.sort((a, b) => a - b)
  const remaining = base.filter((entry) => entry.id !== sourceId).sort(bySlot)
  const targetIndex = remaining.findIndex((entry) => entry.id === targetId)
  if (targetIndex < 0) return entries
  remaining.splice(targetIndex + (position === 'after' ? 1 : 0), 0, source)
  return remaining.map((entry, index) => ({ ...entry, slot: slots[index] })).sort(bySlot)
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
