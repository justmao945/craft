interface BundledCraftSource {
  version: string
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

/** Read-only access to Craft's own source bundled inside the APK, so the agent can inspect the
 *  exact host version offline without a network request. */
export const craftSource = {
  async readFile(path: string): Promise<string> {
    const bundled = await loadBundledSource()
    const clean = path.replace(/^\/+/, '')
    const content = bundled?.files[clean]
    if (content === undefined) throw new Error(`File not found in bundled Craft source: ${clean}`)
    return content
  },
  /** File paths under one directory, or the whole bundled source tree; capped at 500. */
  async list(path?: string, limit = 500): Promise<string[]> {
    const bundled = await loadBundledSource()
    if (!bundled) throw new Error('Bundled Craft source is unavailable')
    const prefix = path ? path.replace(/^\/+|\/+$/g, '') + '/' : ''
    const all = Object.keys(bundled.files).sort()
    const filtered = prefix ? all.filter((p) => p.startsWith(prefix)) : all
    return filtered.slice(0, Math.max(1, Math.min(limit, 500)))
  },
}
