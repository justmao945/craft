import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, TouchEvent } from 'react'

/** Horizontal travel before a touch becomes a drawer drag; a vertical start stays the list's scroll. */
const LOCK = 10
/** A release faster than this, in px per ms, wins over how far the drag went. */
const FLING = 0.5
/** The release velocity is measured over this many ms before the finger lifted. */
const VELOCITY_WINDOW = 100

interface Drag {
  id: number
  startX: number
  startY: number
  /** The drawer's offset when the touch began: nothing, or its full width. */
  origin: number
  width: number
  /** Whether this touch moves the drawer under the finger; undecided while null. */
  dragging: boolean | null
  samples: { x: number; t: number }[]
}

/**
 * The drawer and the chat are one plane that a horizontal drag moves under the finger: a rightward
 * drag on the chat draws the drawer in beside it, a leftward one with the drawer open pushes it
 * back out; on release the two snap open or closed. A tap on the chat beside the drawer closes it.
 * The stylesheet snaps both elements from the shell's `data-drawer`; only the drag's live offset
 * goes through `--drag`, written directly so no frame waits for a render. `onReveal` runs as the
 * drawer starts to show: the page clears what it comes over, such as the keyboard.
 */
export function useDrawerGesture(onReveal: () => void) {
  const [open, setOpen] = useState(false)
  /** A finger is moving the drawer right now. */
  const [dragging, setDragging] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const openRef = useRef(open)
  const drag = useRef<Drag | null>(null)
  const reveal = useRef(onReveal)
  /** The tap on the chat beside the open drawer closes it; the click it synthesises must not then
   *  reach what lies under the finger. */
  const swallowClick = useRef(false)
  useEffect(() => { reveal.current = onReveal }, [onReveal])
  useEffect(() => { openRef.current = open }, [open])

  const offset = (origin: Drag, x: number) => Math.min(origin.width, Math.max(0, origin.origin + x - origin.startX))

  /** The drag's direction over the last moments before release, in px per ms. */
  const velocity = (origin: Drag) => {
    const last = origin.samples[origin.samples.length - 1]
    const first = origin.samples.find((sample) => last.t - sample.t <= VELOCITY_WINDOW) ?? origin.samples[0]
    return (last.x - first.x) / Math.max(1, last.t - first.t)
  }

  return {
    open, setOpen, dragging, shellRef, drawerRef,
    touchHandlers: {
      onTouchStart(event: TouchEvent<HTMLDivElement>) {
        const width = drawerRef.current?.getBoundingClientRect().width ?? 0
        const item = event.changedTouches[0]
        swallowClick.current = false
        // No drawer on screen (another page is open) or a second finger: nothing to move.
        drag.current = width && event.touches.length === 1
          ? { id: item.identifier, startX: item.clientX, startY: item.clientY, origin: openRef.current ? width : 0, width, dragging: null, samples: [] }
          : null
      },
      onTouchMove(event: TouchEvent<HTMLDivElement>) {
        const origin = drag.current
        const item = origin && Array.from(event.changedTouches).find((touch) => touch.identifier === origin.id)
        if (!origin || !item) return
        const dx = item.clientX - origin.startX
        if (origin.dragging === null) {
          const dy = item.clientY - origin.startY
          if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
          // A mostly vertical touch belongs to whatever scrolls under it, as does a leftward one on
          // the closed chat, which has nothing to push back.
          origin.dragging = Math.abs(dx) > Math.abs(dy) && (openRef.current || dx > 0)
          if (!origin.dragging) return
          setDragging(true)
          reveal.current()
        }
        origin.samples.push({ x: item.clientX, t: event.timeStamp })
        shellRef.current?.style.setProperty('--drag', `${offset(origin, item.clientX)}px`)
      },
      onTouchEnd(event: TouchEvent<HTMLDivElement>) {
        const origin = drag.current
        drag.current = null
        setDragging(false)
        const item = origin && Array.from(event.changedTouches).find((touch) => touch.identifier === origin.id)
        if (!origin || !item) return
        if (origin.dragging) {
          const flung = velocity(origin)
          setOpen(flung > FLING || (flung >= -FLING && offset(origin, item.clientX) > origin.width / 2))
        } else if (origin.dragging === null && openRef.current && origin.startX > origin.width) {
          // A tap on the chat beside the open drawer.
          swallowClick.current = true
          setOpen(false)
        }
      },
      onTouchCancel() {
        drag.current = null
        setDragging(false)
      },
      onClickCapture(event: MouseEvent<HTMLDivElement>) {
        if (!swallowClick.current) return
        swallowClick.current = false
        event.stopPropagation()
        event.preventDefault()
      },
    },
  }
}
