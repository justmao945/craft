import { day } from './giftLabels'
import type { Translator } from './i18n'
import type { SquareWork } from './square/catalog'
import type { Gift, Snapshot } from './types'

/** One entry of a version history. */
export interface VersionRow {
  id: string
  title: string
  detail: string
  /** The version in use. */
  current?: boolean
  /** Label of its rollback button; absent when the entry cannot be rolled back to. */
  rollbackLabel?: string
  onRollback?: () => void
}

/** A titled part of a history, such as the Square's releases apart from the device's own. */
export interface VersionGroup {
  id: string
  title?: string
  rows: VersionRow[]
}

/** What an open history lists: a Square work's releases and then the snapshots of the Gift it was
 *  installed as, or a Gift's own snapshots with rollback. The snapshots are keyed by Gift id, so a
 *  history never shows another Gift's. The Square's newest release carries the current mark until
 *  the work is on this device, whose own current snapshot then carries it. */
export function buildVersionGroups({ target, versions, gifts, locale, t, onRollback }: {
  target: { gift: Gift } | { work: SquareWork }
  versions?: { giftId: string; snapshots: Snapshot[] }
  gifts: Gift[]
  locale: string
  t: Translator
  onRollback: (snapshot: Snapshot) => void
}): VersionGroup[] {
  const gift = 'gift' in target ? target.gift : gifts.find((candidate) => candidate.squareId === target.work.id)
  const snapshots = versions && versions.giftId === gift?.id ? versions.snapshots : []
  const snapshotRows = (rollbackable: boolean): VersionRow[] => snapshots.map((snapshot, index) => ({
    id: snapshot.id, title: snapshot.message, detail: new Date(snapshot.createdAt).toLocaleString(locale), current: index === 0,
    rollbackLabel: t('versions.rollback'), onRollback: rollbackable && snapshot.buildId ? () => onRollback(snapshot) : undefined,
  }))
  if (!('work' in target)) return [{ id: 'gift', rows: snapshotRows(true) }]
  return [
    { id: 'square', rows: target.work.releases.map((release, index) => ({
      id: release.version, title: `v${release.version}`, current: index === 0 && !gift?.hasWorkspace,
      detail: `${day(locale, new Date(`${release.date}T00:00:00`).getTime())} · ${t(release.note)}`,
    })) },
    ...(gift?.hasWorkspace ? [{ id: 'local', title: t('square.localVersions'), rows: snapshotRows(false) }] : []),
  ]
}
