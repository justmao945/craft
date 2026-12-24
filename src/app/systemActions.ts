import type { Dispatch, SetStateAction } from 'react'
import type { AgentConfig } from '../shared/types'
import { isChatWallpaper } from '../shared/wallpapers'
import type { ChatWallpaper } from '../shared/wallpapers'
import { normalizeModelSettings, resolveAgentConfig } from '../shared/providers'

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
      // Settings saves routes/keys; the host resolves the chat route from the allowlist catalog
      // (never from endpoints or model names supplied in the event payload).
      const settings = normalizeModelSettings(detail.payload)
      const next = resolveAgentConfig(settings, 'chat')
      setConfig((previous) => ({ ...previous, ...next }))
    } else if (detail.action === 'settings:wallpaper' && isChatWallpaper(detail.payload)) {
      setWallpaper(detail.payload)
    }
  }
  window.addEventListener('craft:system-action', onAction)
  return () => window.removeEventListener('craft:system-action', onAction)
}
