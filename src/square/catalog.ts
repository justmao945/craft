import { BarChart3, BookOpen, CalendarCheck2, GlassWater, Map, Timer } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { MessageKey } from '../i18n'
import { bundles } from './works/bundles'

export interface SquareBundle {
  files: Record<string, string>
  js: string
  css: string
}

export type SquareId = keyof typeof bundles

export type SquareCategory = 'productivity' | 'finance' | 'lifestyle' | 'learning'

/** One published release of a work, as the Square lists it. */
export interface SquareRelease {
  version: string
  /** Release date, YYYY-MM-DD. */
  date: string
  /** i18n key of the release note. */
  note: MessageKey
}

export interface SquareWork {
  id: SquareId
  icon: LucideIcon
  tone: 'mint' | 'blue' | 'orange' | 'lavender' | 'yellow' | 'cyan'
  category: SquareCategory
  /** Who published the work on the Square. */
  author: string
  /** Published releases, newest first. */
  releases: readonly SquareRelease[]
  /** Sources and compiled output; loaded on first use so the app bundle stays small. */
  load: () => Promise<SquareBundle>
}

/** The first release of the six works shipped with the package. */
const firstRelease = { version: '1.0.0', date: '2026-11-25', note: 'square.release.initial' } as const satisfies SquareRelease

/** Works shipped with the app. Names and descriptions are the i18n keys `square.<id>.name|description`. */
const works: readonly Omit<SquareWork, 'load'>[] = [
  { id: 'focus', icon: Timer, tone: 'mint', category: 'productivity', author: 'Craft', releases: [firstRelease] },
  { id: 'ledger', icon: BarChart3, tone: 'blue', category: 'finance', author: 'Craft', releases: [firstRelease] },
  { id: 'habit', icon: CalendarCheck2, tone: 'orange', category: 'productivity', author: 'Craft', releases: [firstRelease] },
  { id: 'travel', icon: Map, tone: 'lavender', category: 'lifestyle', author: 'Craft', releases: [firstRelease] },
  { id: 'words', icon: BookOpen, tone: 'yellow', category: 'learning', author: 'Craft', releases: [firstRelease] },
  { id: 'water', icon: GlassWater, tone: 'cyan', category: 'lifestyle', author: 'Craft', releases: [firstRelease] },
]

export const squareWorks: readonly SquareWork[] = works.map((work) => ({ ...work, load: bundles[work.id] }))
