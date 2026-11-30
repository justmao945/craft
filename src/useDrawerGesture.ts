import { useEffect, useRef } from 'react'
import type { TouchEvent } from 'react'

const DISTANCE = 56

/** A leftward swipe on the assistant opens navigation; vertical scrolling and rightward
 *  swipes stay untouched. */
export function useDrawerGesture(onOpen: () => void) {
  const open = useRef(onOpen)
  useEffect(() => { open.current = onOpen }, [onOpen])
  const start = useRef<{ id: number; x: number; y: number; lastX: number; lastY: number } | null>(null)
  const touch = (event: TouchEvent<HTMLElement>) => Array.from(event.changedTouches).find((item) => item.identifier === start.current?.id)
  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      const item = event.changedTouches[0]
      start.current = item
        ? { id: item.identifier, x: item.clientX, y: item.clientY, lastX: item.clientX, lastY: item.clientY }
        : null
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      const origin = start.current
      const item = touch(event)
      if (!origin || !item) return
      origin.lastX = item.clientX
      origin.lastY = item.clientY
    },
    onTouchEnd() {
      const origin = start.current
      start.current = null
      if (!origin) return
      const dx = origin.lastX - origin.x
      const dy = origin.lastY - origin.y
      // The drawer mounts only now: its dismiss layer cannot receive the rest of this gesture.
      if (dx < -DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.4) open.current()
    },
    onTouchCancel() { start.current = null },
  }
}
