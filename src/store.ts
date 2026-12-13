import { AlarmClock, BarChart3, Bike, Blocks, BookOpen, Calculator, CalendarCheck2, Camera, CloudSun, Dumbbell, GlassWater, HeartPulse, Languages, ListTodo, Map as MapIcon, Music, NotebookPen, PenLine, Quote, ShoppingCart, Timer, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { z } from 'zod'
import { compileProject } from './compiler/compiler'
import { detectLanguage, translate } from './i18n'
import type { Language } from './i18n'
import { appStore } from './native'
import type { AppInfo } from './types'

/** Sources and compiled output of one work, ready for installation. */
export interface StoreBundle {
  files: Record<string, string>
  js: string
  css: string
}

/** User-visible copy in both app languages. */
export type LocalizedText = Record<Language, string>

export interface StoreRelease {
  version: string
  /** Release date, YYYY-MM-DD. */
  date: string
  note: LocalizedText
}

export interface StoreWork {
  id: string
  icon: LucideIcon
  tone: 'mint' | 'blue' | 'orange' | 'lavender' | 'yellow' | 'cyan'
  category: 'productivity' | 'finance' | 'lifestyle' | 'learning'
  /** Who published the work on the App Store. */
  author: string
  name: LocalizedText
  description: LocalizedText
  /** Published releases, newest first. */
  releases: readonly StoreRelease[]
  /** Reads the work's sources from fetched upstream/master and compiles them on device. */
  load: () => Promise<StoreBundle>
}

/**
 * The App Store loads built-in apps bundled directly inside the APK (public/builtin-apps/bundle.json).
 * No Git clone or network sync is required; every built-in app compiles and installs offline.
 */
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

interface BuiltinBundle {
  catalog: z.infer<typeof catalogSchema>
  works: Record<string, Record<string, string>>
}

let works: StoreWork[] = []
let inflight: Promise<StoreWork[]> | undefined

/** App Store metadata by work id, for App icons and workspace restores. Mutated in place on every
 *  (re)load so the synchronous render helpers always see the latest catalog. */
export const workByStoreId = new Map<string, StoreWork>()

function adopt(bundle: BuiltinBundle): StoreWork[] {
  const parsed = catalogSchema.parse(bundle.catalog)
  works = parsed.works.map((work) => ({
    ...work,
    icon: icons[work.icon] ?? Blocks,
    load: async () => {
      const files = bundle.works[work.id]
      if (!files || !Object.keys(files).length) throw new Error(`Missing built-in app sources for ${work.id}`)
      const result = await compileProject(files)
      if (result.diagnostics.length || !result.js) throw new Error(result.diagnostics.join('\n'))
      return { files, js: result.js, css: result.css }
    },
  }))
  workByStoreId.clear()
  for (const work of works) workByStoreId.set(work.id, work)
  return works
}

async function fetchBuiltinBundle(): Promise<BuiltinBundle> {
  const response = await fetch('/builtin-apps/bundle.json')
  if (!response.ok) throw new Error(`Failed to load built-in apps (${response.status})`)
  return await response.json() as BuiltinBundle
}

/** Loads the built-in App Store catalog directly from bundled APK assets (instant, offline). */
export function refreshStoreWorks(force = false): Promise<StoreWork[]> {
  if (!force && works.length) return Promise.resolve(works)
  if (!inflight) {
    inflight = fetchBuiltinBundle()
      .then(adopt)
      .finally(() => { inflight = undefined })
  }
  return inflight
}

/** Re-reads the built-in App Store catalog from bundled APK assets. */
export async function reloadStoreWorks(): Promise<StoreWork[]> {
  return adopt(await fetchBuiltinBundle())
}
/** Publishes an App Store work that kept only its project: the workspace as it stands is built and released. */
async function republish(app: AppInfo, message: string): Promise<AppInfo> {
  const workspace = await appStore.getWorkspace(app.id)
  const result = await compileProject(workspace.files)
  if (result.diagnostics.length || !result.js) throw new Error(result.diagnostics.join('\n'))
  const snapshot = await appStore.createSnapshot(app.id, message)
  await appStore.saveBuild(app.id, snapshot.id, result.js, result.css, false)
  return appStore.publish(app.id, snapshot.id)
}

let installTail: Promise<void> = Promise.resolve()

/** Installs an App Store work as an App (release build, first snapshot) unless it already is one.
 *  Sources already live in the shared clone; installing compiles them and writes the release.
 *  An App uninstalled from its run window but kept as a project is published again from that project.
 *  Installs are serialized: each compiles a work and writes an App's artifacts. */
export function installStoreWork(work: StoreWork): Promise<AppInfo> {
  const language = detectLanguage()
  const job = installTail.then(async () => {
    const existing = (await appStore.listApps()).find((candidate) => candidate.storeId === work.id)
    if (existing?.releaseSnapshotId) return existing
    if (existing) return republish(existing, translate(language, 'store.republishMessage'))
    const bundle = await work.load()
    return appStore.installStoreWork({
      storeId: work.id, name: work.name[language], files: bundle.files, js: bundle.js, css: bundle.css,
      message: translate(language, 'store.snapshotMessage'),
    })
  })
  installTail = job.then(() => undefined, () => undefined)
  return job
}

