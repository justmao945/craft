import type { Dispatch, SetStateAction } from 'react'
import type { AgentConfig } from '../shared/types'
import { isChatWallpaper } from '../shared/wallpapers'
import type { ChatWallpaper } from '../shared/wallpapers'

interface SystemActionHost {
  setConfig: Dispatch<SetStateAction<AgentConfig>>
  setWallpaper: (wallpaper: ChatWallpaper) => void
}

/** Host-side effects of system App actions. A system App never calls host APIs directly; it emits
 *  one typed action through its manifest-gated native capability, and this adapter applies it. */
export function listenForSystemActions({ setConfig, setWallpaper }: SystemActionHost): () => void {
  const onAction = (event: Event) => {
    const detail = (event as CustomEvent<{ action?: string; payload?: unknown }>).detail
    if (!detail?.action) return
    if (detail.action === 'settings:config' && detail.payload && typeof detail.payload === 'object') {
      const next = detail.payload as Partial<AgentConfig>
      setConfig((previous) => ({
        ...previous,
        apiKey: typeof next.apiKey === 'string' ? next.apiKey : previous.apiKey,
        reasoningEffort: next.reasoningEffort ?? previous.reasoningEffort,
        compactionPercent: typeof next.compactionPercent === 'number' ? next.compactionPercent : previous.compactionPercent,
      }))
    } else if (detail.action === 'settings:wallpaper' && isChatWallpaper(detail.payload)) {
      setWallpaper(detail.payload)
    }
  }
  window.addEventListener('craft:system-action', onAction)
  return () => window.removeEventListener('craft:system-action', onAction)
}
