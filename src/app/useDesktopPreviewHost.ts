import { useCallback, useLayoutEffect } from 'react'
import type { RefObject } from 'react'

interface DesktopPreviewBridge {
  update(left: number, top: number, width: number, height: number): void
  /** Two animation frames after `craft:preview-drag-start`: the chat column is rasterized. */
  dragReady(): void
  /** Both side panes were rasterized behind the window cover; the track is back on chat. */
  warmDone(): void
}

declare global {
  interface Window {
    /** Direct chat-only native bridge; the isolated App WebView never receives it. */
    CraftDesktopPreview?: DesktopPreviewBridge
  }
}

export function syncDesktopPreviewHost(host: HTMLDivElement | null) {
  const bridge = window.CraftDesktopPreview
  if (!host || !bridge) return
  const rect = host.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  bridge.update(rect.left, rect.top, rect.width, rect.height)
}

/** Aligns the native desktop child to its real React host. Direct touch moves call the sync
 *  function themselves; CSS transitions are followed until their actual end, not a timer. */
export function useDesktopPreviewHost({ hostRef }: {
  hostRef: RefObject<HTMLDivElement | null>
}) {
  const sync = useCallback(() => syncDesktopPreviewHost(hostRef.current), [hostRef])

  useLayoutEffect(() => {
    const host = hostRef.current
    const track = host?.closest('.shell-track')
    if (!host || !track) return
    const observer = new ResizeObserver(sync)
    observer.observe(host)
    let frame = 0
    const follow = (event: Event) => {
      if (event.target !== track || (event as TransitionEvent).propertyName !== 'transform') return
      cancelAnimationFrame(frame)
      const paint = () => {
        sync()
        frame = requestAnimationFrame(paint)
      }
      paint()
    }
    const stop = (event: Event) => {
      if (event.target !== track || (event as TransitionEvent).propertyName !== 'transform') return
      cancelAnimationFrame(frame)
      frame = 0
      // The final transformed rectangle is the authoritative settled native position.
      sync()
    }
    track.addEventListener('transitionrun', follow)
    track.addEventListener('transitionend', stop)
    track.addEventListener('transitioncancel', stop)
    sync()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      track.removeEventListener('transitionrun', follow)
      track.removeEventListener('transitionend', stop)
      track.removeEventListener('transitioncancel', stop)
    }
  }, [hostRef, sync])
}
