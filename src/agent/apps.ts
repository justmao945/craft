import { appStore } from '../platform/native'
import type { AppInfo } from '../shared/types'

/** The App a general-chat tool named: by id, or by exact name (case-insensitive). */
export async function resolveApp(key: string): Promise<AppInfo> {
  const wanted = key.trim().toLocaleLowerCase()
  const matches = (await appStore.listApps()).filter((app) => app.id === key.trim() || app.name.toLocaleLowerCase() === wanted)
  if (matches.length === 1) return matches[0]
  throw new Error(matches.length
    ? `Several Apps match. Pick one: ${matches.map((app) => `${app.name} (${app.id})`).join(', ')}`
    : `No App matches "${key}". Use app list to see names and ids.`)
}

export const noProject = (app: AppInfo) => `"${app.name}" has no development project (its sources were deleted); it can only run`
export const buildStatus = (app: AppInfo) => app.releaseSnapshotId ? (app.hasDraft ? 'published, with unpublished changes' : 'published') : app.hasDraft ? 'draft, not published' : 'no build yet'
