import { bridge } from './native'

/** State of the bundled Craft source snapshot (or local repo). */
export interface SourceRepoStatus {
  initialized: boolean
  head?: string
  upstream?: string
  origin?: string
  dirty: boolean
  changes: string[]
  ahead: number
  behind: number
  sync?: string
}

interface BundledCraftSource {
  version: string
  commit: string
  files: Record<string, string>
}

let bundledPromise: Promise<BundledCraftSource | undefined> | undefined

function loadBundledSource(): Promise<BundledCraftSource | undefined> {
  if (!bundledPromise) {
    bundledPromise = fetch('/craft-source/bundle.json')
      .then((res) => res.ok ? res.json() as Promise<BundledCraftSource> : undefined)
      .catch(() => undefined)
  }
  return bundledPromise
}

/** Provides access to Craft's own versioned source code bundled inside the APK (offline),
 *  with fallback to native SourceRepo where applicable. */
export const sourceRepo = {
  async sync(): Promise<SourceRepoStatus> {
    const bundled = await loadBundledSource()
    if (bundled) {
      return {
        initialized: true,
        head: `${bundled.version}@${bundled.commit}`,
        dirty: false,
        changes: [],
        ahead: 0,
        behind: 0,
        sync: 'up-to-date',
      }
    }
    return JSON.parse((await bridge.store.syncSourceRepo()).status) as SourceRepoStatus
  },
  async status(): Promise<SourceRepoStatus> {
    const bundled = await loadBundledSource()
    if (bundled) {
      return {
        initialized: true,
        head: `${bundled.version}@${bundled.commit}`,
        dirty: false,
        changes: [],
        ahead: 0,
        behind: 0,
      }
    }
    return JSON.parse((await bridge.store.getSourceRepoStatus()).status) as SourceRepoStatus
  },
  async appChanged(appId: string, since?: string): Promise<boolean> {
    return (await bridge.store.getSourceRepoAppChanged({ appId, since })).changed
  },
  async readFile(path: string): Promise<string> {
    const bundled = await loadBundledSource()
    const clean = path.replace(/^\/+/, '')
    if (bundled && clean in bundled.files) return bundled.files[clean]
    return (await bridge.store.readSourceRepoFile({ path })).content
  },
  /** File paths under one directory, or the whole bundled Craft source tree; capped at 500. */
  async list(path?: string, limit = 500): Promise<string[]> {
    const bundled = await loadBundledSource()
    if (bundled) {
      const prefix = path ? path.replace(/^\/+|\/+$/g, '') + '/' : ''
      const all = Object.keys(bundled.files).sort()
      const filtered = prefix ? all.filter((p) => p.startsWith(prefix)) : all
      return filtered.slice(0, Math.max(1, Math.min(limit, 500)))
    }
    return (await bridge.store.listUpstreamFiles({ path, limit })).files
  },
  async files(directory: string): Promise<Record<string, string>> {
    const bundled = await loadBundledSource()
    if (bundled) {
      const prefix = directory.replace(/^\/+|\/+$/g, '') + '/'
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(bundled.files)) {
        if (key.startsWith(prefix)) result[key.slice(prefix.length)] = value
      }
      if (Object.keys(result).length) return result
    }
    return JSON.parse((await bridge.store.getSourceRepoFiles({ directory })).files) as Record<string, string>
  },
}
