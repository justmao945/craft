import { useEffect, useState } from 'react'
import { appSettings } from '../platform/native'
import { isChatWallpaper } from '../shared/wallpapers'
import type { ChatWallpaper } from '../shared/wallpapers'

const WALLPAPER_KEY = 'chatWallpaper.v1'

/** Resolves once the image is decoded, or shortly anyway if it never arrives. */
function decoded(url: string): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  const image = new Image()
  image.onload = () => { void image.decode().then(resolve, resolve) }
  image.onerror = () => resolve()
  image.src = url
  setTimeout(resolve, 1500)
  return promise
}

/** Restores the chat-only wallpaper; Settings writes it through its manifest-gated capability. `ready`
 *  turns true once the saved wallpaper is known and, for a photo, decoded, so it never pops in after
 *  the chat: the launch splash waits for it. */
export function useChatWallpaper(enabled: boolean, showError: (error: unknown) => void) {
  const [wallpaper, setWallpaper] = useState<ChatWallpaper>('default')
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void appSettings.get<unknown>(WALLPAPER_KEY, 'default').then(async (value) => {
      const saved = isChatWallpaper(value) ? value : 'default'
      if (typeof saved === 'object') await decoded(saved.uri)
      if (cancelled) return
      setWallpaper(saved)
      setLoaded(true)
    }).catch((error) => {
      showError(error)
      if (!cancelled) setLoaded(true)
    })
    return () => { cancelled = true }
  }, [enabled, showError])
  // Without storage access the authorization gate shows, which has no wallpaper to wait for.
  return { wallpaper, setWallpaper, ready: !enabled || loaded }
}
