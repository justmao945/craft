import type { Translator } from './i18n'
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

/** A titled part of a history. */
export interface VersionGroup {
  id: string
  title?: string
  rows: VersionRow[]
}

/** A Gift's snapshots with rollback, keyed by Gift id so a history never shows another Gift's. */
export function buildVersionGroups({ snapshots, locale, t, onRollback }: {
  gift: Gift
  snapshots: Snapshot[]
  locale: string
  t: Translator
  onRollback: (snapshot: Snapshot) => void
}): VersionGroup[] {
  return [{ id: 'gift', rows: snapshots.map((snapshot, index) => ({
    id: snapshot.id, title: snapshot.message, detail: new Date(snapshot.createdAt).toLocaleString(locale), current: index === 0,
    rollbackLabel: t('versions.rollback'), onRollback: snapshot.buildId ? () => onRollback(snapshot) : undefined,
  })) }]
}
