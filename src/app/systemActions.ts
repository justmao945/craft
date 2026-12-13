import type { Dispatch, SetStateAction } from 'react'
import { appStore, preview } from '../platform/native'
import { installStoreWork, refreshStoreWorks } from '../catalog/store'
import type { AgentConfig } from '../shared/types'
import { normalizeWallpaperConfig } from './wallpapers'
import type { WallpaperConfig } from './wallpapers'

interface SystemActionHost {
  setConfig: Dispatch<SetStateAction<AgentConfig>>
  setWallpaper: Dispatch<SetStateAction<WallpaperConfig>>
  refreshApps: () => Promise<void>
  showError: (error: unknown) => void
}

/** Host-side effects of system App actions. A system App never calls host APIs directly; it emits
 *  one typed action through its manifest-gated native capability, and this adapter applies it. */
export function listenForSystemActions({ setConfig, setWallpaper, refreshApps, showError }: SystemActionHost): () => void {
  const onAction = (event: Event) => {
    const detail = (event as CustomEvent<{ action?: string; payload?: unknown }>).detail
    if (!detail?.action) return
    if (detail.action === 'settings:wallpaper' && detail.payload) {
      setWallpaper(normalizeWallpaperConfig(detail.payload))
    } else if (detail.action === 'settings:config' && detail.payload && typeof detail.payload === 'object') {
      const next = detail.payload as Partial<AgentConfig>
      setConfig((previous) => ({
        ...previous,
        apiKey: typeof next.apiKey === 'string' ? next.apiKey : previous.apiKey,
        reasoningEffort: next.reasoningEffort ?? previous.reasoningEffort,
        compactionPercent: typeof next.compactionPercent === 'number' ? next.compactionPercent : previous.compactionPercent,
      }))
    } else if (detail.action === 'store:select' && typeof detail.payload === 'string') {
      const storeId = detail.payload
      void (async () => {
        try {
          const installed = (await appStore.listApps()).find((app) => app.storeId === storeId && app.releaseSnapshotId)
          if (installed) {
            await preview.openRelease(installed.id, installed.name)
            return
          }
          const work = (await refreshStoreWorks()).find((item) => item.id === storeId)
          if (!work) return
          const app = await installStoreWork(work)
          await refreshApps()
          await preview.openRelease(app.id, app.name)
        } catch (error) {
          showError(error)
        }
      })()
    }
  }
  window.addEventListener('craft:system-action', onAction)
  return () => window.removeEventListener('craft:system-action', onAction)
}
