import { BarChart3, BookOpen, CalendarCheck2, GlassWater, Map, Timer } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { bundles } from './works/bundles'

export interface SquareBundle {
  files: Record<string, string>
  js: string
  css: string
}

export type SquareId = keyof typeof bundles

export interface SquareWork {
  id: SquareId
  icon: LucideIcon
  tone: 'mint' | 'blue' | 'orange' | 'lavender' | 'yellow' | 'cyan'
  /** Sources and compiled output; loaded on first use so the app bundle stays small. */
  load: () => Promise<SquareBundle>
}

/** Storage namespace of a work run straight from the Square; PreviewActivity derives the same id. */
export const squareGiftId = (id: SquareId): string => `square-${id}`

/** Works shipped with the app. Names and descriptions are the i18n keys `square.<id>.name|description`. */
const works: readonly Omit<SquareWork, 'load'>[] = [
  { id: 'focus', icon: Timer, tone: 'mint' },
  { id: 'ledger', icon: BarChart3, tone: 'blue' },
  { id: 'habit', icon: CalendarCheck2, tone: 'orange' },
  { id: 'travel', icon: Map, tone: 'lavender' },
  { id: 'words', icon: BookOpen, tone: 'yellow' },
  { id: 'water', icon: GlassWater, tone: 'cyan' },
]

export const squareWorks: readonly SquareWork[] = works.map((work) => ({ ...work, load: bundles[work.id] }))
