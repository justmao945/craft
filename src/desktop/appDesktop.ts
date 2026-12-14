/** Sparse home-screen entries. Slot numbers are stable across restarts; empty slots are meaningful. */
export type DesktopEntry =
  | { id: string; kind: 'app'; slot: number }
  | { id: string; kind: 'folder'; slot: number; name: string; appIds: string[] }

export const DESKTOP_COLUMNS = 3
export const DESKTOP_LAYOUT_KEY = 'appDesktop.v3'

export interface DesktopApp {
  id: string
}

function firstFreeSlot(entries: DesktopEntry[], occupied = new Set(entries.map((entry) => entry.slot))): number {
  let slot = 0
  while (occupied.has(slot)) slot++
  return slot
}

function bySlot(a: DesktopEntry, b: DesktopEntry): number {
  return a.slot - b.slot
}

/** Migrates older desktop layouts, drops deleted Apps, repairs collisions and fills new Apps into gaps.
 *  Built-in system Apps are ordinary Apps in this model; their uninstall protection lives on AppInfo. */
export function normalizeDesktop(value: unknown, apps: DesktopApp[]): DesktopEntry[] {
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
  for (const item of saved) {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || used.has(item.id)) continue
    const id = item.id
    const kind = 'kind' in item ? item.kind : undefined
    const savedSlot = 'slot' in item ? item.slot : undefined
    // Old layouts stored built-in Apps as kind 'system'; both kinds now become plain Apps.
    if ((kind === 'app' || kind === 'system') && available.has(id)) {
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
  for (const app of apps) {
    if (!used.has(app.id)) result.push({ id: app.id, kind: 'app', slot: takeSlot(undefined) })
  }
  return result.sort(bySlot)
}

function withoutApp(entries: DesktopEntry[], appId: string): DesktopEntry[] {
  return entries.flatMap((entry): DesktopEntry[] => {
    if (entry.kind === 'app') return entry.id === appId ? [] : [entry]
    const appIds = entry.appIds.filter((id) => id !== appId)
    if (appIds.length === entry.appIds.length) return [entry]
    if (appIds.length === 1) return [{ id: appIds[0], kind: 'app', slot: entry.slot }]
    return appIds.length ? [{ ...entry, appIds }] : []
  })
}

/** Merges Apps into a folder or swaps two top-level slots. */
export function dropDesktopEntry(entries: DesktopEntry[], sourceId: string, targetId: string, merge: boolean): DesktopEntry[] {
  if (sourceId === targetId) return entries
  const source = entries.find((entry) => entry.id === sourceId)
  const target = entries.find((entry) => entry.id === targetId)
  const nested = !source && entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))
  if (!target || (!source && !nested) || (merge && source?.kind === 'folder')) return entries
  const sourceItemId = source?.id ?? sourceId

  if (merge && target.kind === 'app') {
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
  const moved: DesktopEntry = { id: sourceItemId, kind: 'app', slot: target.slot }
  return [...remaining.map((entry): DesktopEntry => entry.id === targetId ? { ...entry, slot: displacedSlot } : entry), moved].sort(bySlot)
}

/** Puts any top-level App or folder member into an empty grid cell, preserving every other gap. */
export function moveDesktopToSlot(entries: DesktopEntry[], sourceId: string, slot: number): DesktopEntry[] {
  if (!Number.isInteger(slot) || slot < 0 || entries.some((entry) => entry.slot === slot && entry.id !== sourceId)) return entries
  const source = entries.find((entry) => entry.id === sourceId)
  if (source) return source.slot === slot ? entries : entries.map((entry) => entry.id === sourceId ? { ...entry, slot } : entry).sort(bySlot)
  if (!entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))) return entries
  const moved: DesktopEntry = { id: sourceId, kind: 'app', slot }
  return [...withoutApp(entries, sourceId), moved].sort(bySlot)
}

export type DesktopInsertPosition = 'before' | 'after'

/** Inserts an App before/after a target moving at most 1 other App:
 *  1. If the adjacent slot on the requested side is empty, place there (0 displaced).
 *  2. If placing at the desired slot only needs shifting 1 App to the next slot, shift that single App.
 *  3. Otherwise (would displace >1 App), fall back to swapping source and target only. */
export function insertDesktopEntry(entries: DesktopEntry[], sourceId: string, targetId: string, position: DesktopInsertPosition): DesktopEntry[] {
  if (sourceId === targetId) return entries
  const target = entries.find((entry) => entry.id === targetId)
  if (!target) return entries
  const existing = entries.find((entry) => entry.id === sourceId)
  const nested = !existing && entries.some((entry) => entry.kind === 'folder' && entry.appIds.includes(sourceId))
  if (!existing && !nested) return entries

  const remaining = (nested ? withoutApp(entries, sourceId) : entries.filter((entry) => entry.id !== sourceId))
  const bySlotMap = new Map(remaining.map((entry) => [entry.slot, entry]))
  const makeSource = (slot: number): DesktopEntry => existing ? { ...existing, slot } : { id: sourceId, kind: 'app', slot }

  const adjacent = position === 'before' ? target.slot - 1 : target.slot + 1
  if (adjacent >= 0 && !bySlotMap.has(adjacent)) {
    return [...remaining, makeSource(adjacent)].sort(bySlot)
  }

  const desired = position === 'before' ? target.slot : target.slot + 1
  if (!bySlotMap.has(desired)) {
    return [...remaining, makeSource(desired)].sort(bySlot)
  }

  if (!bySlotMap.has(desired + 1)) {
    const shifted = remaining.map((entry): DesktopEntry =>
      entry.slot === desired ? { ...entry, slot: desired + 1 } : entry)
    return [...shifted, makeSource(desired)].sort(bySlot)
  }

  if (desired >= 2 && !bySlotMap.has(desired - 2) && bySlotMap.has(desired - 1)) {
    const shifted = remaining.map((entry): DesktopEntry =>
      entry.slot === desired - 1 ? { ...entry, slot: desired - 2 } : entry)
    return [...shifted, makeSource(desired - 1)].sort(bySlot)
  }

  return dropDesktopEntry(entries, sourceId, targetId, false)
}

/** Reorders an App inside its folder before/after another member. */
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
