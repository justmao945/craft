import type { DevelopmentSnapshot } from '@craft/sdk'

function reconcileValue(previous: unknown, next: unknown): unknown {
  if (Object.is(previous, next)) return previous
  if (Array.isArray(previous) && Array.isArray(next)) {
    let changed = previous.length !== next.length
    const value = next.map((item, index) => {
      const merged = index < previous.length ? reconcileValue(previous[index], item) : item
      if (!Object.is(merged, previous[index])) changed = true
      return merged
    })
    return changed ? value : previous
  }
  if (typeof previous === 'object' && previous !== null && !Array.isArray(previous)
    && typeof next === 'object' && next !== null && !Array.isArray(next)) {
    const prev = previous as Record<string, unknown>
    const nxt = next as Record<string, unknown>
    const previousKeys = Object.keys(prev)
    const nextKeys = Object.keys(nxt)
    if (previousKeys.length !== nextKeys.length) return next
    let changed = false
    const value: Record<string, unknown> = {}
    for (const key of nextKeys) {
      if (!Object.prototype.hasOwnProperty.call(prev, key)) return next
      const merged = reconcileValue(prev[key], nxt[key])
      value[key] = merged
      if (!Object.is(merged, prev[key])) changed = true
    }
    return changed ? value : previous
  }
  return next
}

/** Preserves object references for unchanged projects, cards, todos and history so a live field
 *  update only re-renders its own subtree. GeneratedAt-only changes keep the previous snapshot. */
export function reconcileSnapshot(
  previous: DevelopmentSnapshot | undefined,
  next: DevelopmentSnapshot,
): DevelopmentSnapshot {
  if (!previous) return next
  const projects = reconcileValue(previous.projects, next.projects) as DevelopmentSnapshot['projects']
  if (projects === previous.projects) return previous
  return { ...next, projects }
}
