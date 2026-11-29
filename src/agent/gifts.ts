import { giftStore } from '../native/craft'
import type { Gift } from '../types'

/** The Gift a general-chat tool named: by id, or by exact name (case-insensitive). */
export async function resolveGift(key: string): Promise<Gift> {
  const wanted = key.trim().toLocaleLowerCase()
  const matches = (await giftStore.listGifts()).filter((gift) => gift.id === key.trim() || gift.name.toLocaleLowerCase() === wanted)
  if (matches.length === 1) return matches[0]
  throw new Error(matches.length
    ? `Several Gifts match. Pick one: ${matches.map((gift) => `${gift.name} (${gift.id})`).join(', ')}`
    : `No Gift matches "${key}". list_gifts shows the names and ids.`)
}

export const noProject = (gift: Gift) => `"${gift.name}" has no development project (its sources were deleted); it can only run`
export const buildStatus = (gift: Gift) => gift.releaseSnapshotId ? (gift.hasDraft ? 'published, with unpublished changes' : 'published') : gift.hasDraft ? 'draft, not published' : 'no build yet'
