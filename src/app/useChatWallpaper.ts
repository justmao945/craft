import { useEffect, useState } from 'react'
import { appSettings } from '../platform/native'
import { isChatWallpaper } from '../shared/wallpapers'
import type { ChatWallpaper } from '../shared/wallpapers'

const WALLPAPER_KEY = 'chatWallpaper.v1'

/** Restores the chat-only wallpaper; Settings writes it through its manifest-gated capability. */
export function useChatWallpaper(enabled: boolean, showError: (error: unknown) => void) {
  const [wallpaper, setWallpaper] = useState<ChatWallpaper>('default')
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void appSettings.get<unknown>(WALLPAPER_KEY, 'default').then((value) => {
      if (!cancelled && isChatWallpaper(value)) setWallpaper(value)
    }).catch(showError)
    return () => { cancelled = true }
  }, [enabled, showError])
  return { wallpaper, setWallpaper }
}
