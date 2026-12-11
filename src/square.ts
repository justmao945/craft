import { AlarmClock, BarChart3, Bike, Blocks, BookOpen, Calculator, CalendarCheck2, Camera, CloudSun, Dumbbell, GlassWater, HeartPulse, Languages, ListTodo, Map as MapIcon, Music, NotebookPen, PenLine, Quote, ShoppingCart, Timer, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { z } from 'zod'
import { compileProject } from './compiler/compiler'
import { detectLanguage, translate } from './i18n'
import type { Language } from './i18n'
import { appSettings, giftStore } from './native'
import { sourceRepo } from './repository'
import type { Gift } from './types'

/** Sources and compiled output of one work, ready for installation. */
export interface SquareBundle {
  files: Record<string, string>
  js: string
  css: string
}

/** User-visible copy in both app languages. */
export type LocalizedText = Record<Language, string>

export interface SquareRelease {
  version: string
  /** Release date, YYYY-MM-DD. */
  date: string
  note: LocalizedText
}

export interface SquareWork {
  id: string
  icon: LucideIcon
  tone: 'mint' | 'blue' | 'orange' | 'lavender' | 'yellow' | 'cyan'
  category: 'productivity' | 'finance' | 'lifestyle' | 'learning'
  /** Who published the work on the Square. */
  author: string
  name: LocalizedText
  description: LocalizedText
  /** Published releases, newest first. */
  releases: readonly SquareRelease[]
  /** Reads the work's sources from fetched upstream/master and compiles them on device. */
  load: () => Promise<SquareBundle>
}

/**
 * The Square is the fetched upstream/master of github.com/justmao945/craft (SourceRepo):
 * gifts/catalog.json, one gifts/<id>/ directory per work. Syncing clones on first use and only fetches
 * official updates afterwards, never touching local workspaces; with a clone present, everything
 * below also works offline. Nothing is bundled in the app package.
 */
/** Minimum interval between automatic syncs; the agent can always force one. */
const SYNC_TTL_MS = 6 * 60 * 60 * 1000

/** Icons a catalog entry may name; anything unknown falls back to Blocks. */
const icons: Record<string, LucideIcon> = {
  AlarmClock, BarChart3, Bike, BookOpen, Calculator, CalendarCheck2, Camera, CloudSun, Dumbbell,
  GlassWater, HeartPulse, Languages, ListTodo, Map: MapIcon, Music, NotebookPen, PenLine, Quote,
  ShoppingCart, Timer, Wallet,
}

const localized = z.object({ zh: z.string(), en: z.string() })
const catalogSchema = z.object({
  version: z.number(),
  works: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    icon: z.string(),
    tone: z.enum(['mint', 'blue', 'orange', 'lavender', 'yellow', 'cyan']),
    category: z.enum(['productivity', 'finance', 'lifestyle', 'learning']),
    author: z.string(),
    name: localized,
    description: localized,
    releases: z.array(z.object({ version: z.string(), date: z.string(), note: localized })).min(1),
  })).min(1),
})

let works: SquareWork[] = []
let syncedAt = 0
let stampLoaded = false
let inflight: Promise<SquareWork[]> | undefined

/** Square metadata by work id, for Gift icons and workspace restores. Mutated in place on every
 *  (re)load so the synchronous render helpers always see the latest catalog. */
export const workBySquareId = new Map<string, SquareWork>()

function adopt(catalog: z.infer<typeof catalogSchema>): SquareWork[] {
  works = catalog.works.map((work) => ({
    ...work,
    icon: icons[work.icon] ?? Blocks,
    load: async () => {
      const files = await sourceRepo.files('gifts/' + work.id)
      const result = await compileProject(files)
      if (result.diagnostics.length || !result.js) throw new Error(result.diagnostics.join('\n'))
      return { files, js: result.js, css: result.css }
    },
  }))
  workBySquareId.clear()
  for (const work of works) workBySquareId.set(work.id, work)
  return works
}

/** The catalog from fetched upstream/master. App startup forces a background fetch; later refreshes
 *  use the TTL unless forced, and never block the rest of the app (no store lock).
 *  An offline device with a clone just reads it; only a Square never cloned throws the sync error. */
export function refreshSquareWorks(force = false): Promise<SquareWork[]> {
  if (!inflight) {
    inflight = (async () => {
      if (!stampLoaded) {
        syncedAt = await appSettings.get('squareSyncedAt', 0)
        stampLoaded = true
      }
      const stale = force || Date.now() - syncedAt >= SYNC_TTL_MS
      if (works.length && !stale) return works
      let syncError: unknown
      if (stale) {
        try {
          await sourceRepo.sync()
          syncedAt = Date.now()
          void appSettings.set('squareSyncedAt', syncedAt).catch(() => {})
        } catch (error) {
          syncError = error
        }
      }
      try {
        return adopt(catalogSchema.parse(JSON.parse(await sourceRepo.readFile('gifts/catalog.json'))))
      } catch (error) {
        if (syncError) throw syncError
        throw error
      }
    })().finally(() => {
      inflight = undefined
    })
  }
  return inflight
}

/** Re-reads the catalog from already fetched upstream/master, without another network fetch. */
export async function reloadSquareWorks(): Promise<SquareWork[]> {
  return adopt(catalogSchema.parse(JSON.parse(await sourceRepo.readFile('gifts/catalog.json'))))
}

/** Publishes a Square work that kept only its project: the workspace as it stands is built and released. */
async function republish(gift: Gift, message: string): Promise<Gift> {
  const workspace = await giftStore.getWorkspace(gift.id)
  const result = await compileProject(workspace.files)
  if (result.diagnostics.length || !result.js) throw new Error(result.diagnostics.join('\n'))
  const snapshot = await giftStore.createSnapshot(gift.id, message)
  await giftStore.saveBuild(gift.id, snapshot.id, result.js, result.css, false)
  return giftStore.publish(gift.id, snapshot.id)
}

let installTail: Promise<void> = Promise.resolve()

/** Installs a Square work as a Gift (release build, first snapshot) unless it already is one.
 *  Sources already live in the shared clone; installing compiles them and writes the release.
 *  A Gift uninstalled from its run window but kept as a project is published again from that project.
 *  Installs are serialized: each compiles a work and writes a Gift's artifacts. */
export function installSquareWork(work: SquareWork): Promise<Gift> {
  const language = detectLanguage()
  const job = installTail.then(async () => {
    const existing = (await giftStore.listGifts()).find((candidate) => candidate.squareId === work.id)
    if (existing?.releaseSnapshotId) return existing
    if (existing) return republish(existing, translate(language, 'square.republishMessage'))
    const bundle = await work.load()
    return giftStore.installSquareWork({
      squareId: work.id, name: work.name[language], files: bundle.files, js: bundle.js, css: bundle.css,
      message: translate(language, 'square.snapshotMessage'),
    })
  })
  installTail = job.then(() => undefined, () => undefined)
  return job
}

