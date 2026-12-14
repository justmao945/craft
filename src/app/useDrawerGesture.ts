import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, TouchEvent } from 'react'

export type DrawerSide = 'left' | 'right'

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
  /** The side is chosen from the opening state or the first horizontal movement. */
  side?: DrawerSide
  origin: number
  width: number
  dragging: boolean | null
  /** A rightward swipe owned by a hidden App resumes it without moving a drawer. */
  direct?: boolean
  samples: { x: number; t: number }[]
}

export interface DirectRightAction {
  enabled: () => boolean
  run: () => void
}

const direction = (side: DrawerSide): number => side === 'left' ? 1 : -1

/** Two mirrored drawers and the chat form one plane. A rightward drag opens the app drawer,
 *  a leftward drag opens development tasks; when either is open, the reverse drag closes it.
 *  The open drawer is controlled by the shell state machine; only the live drag offset is
 *  written directly to CSS, so a frame never waits for React. */
export function useDrawerGesture({ open, enabled = true, onReveal, onOpen, onClose, directRight }: {
  open?: DrawerSide
  enabled?: boolean
  onReveal: () => void
  onOpen: (side: DrawerSide) => void
  onClose: () => void
  directRight?: DirectRightAction
}) {
  const [dragging, setDragging] = useState<DrawerSide>()
  const shellRef = useRef<HTMLDivElement>(null)
  const leftDrawerRef = useRef<HTMLElement>(null)
  const rightDrawerRef = useRef<HTMLElement>(null)
  const openRef = useRef(open)
  const enabledRef = useRef(enabled)
  const drag = useRef<Drag | null>(null)
  const reveal = useRef(onReveal)
  const openDrawer = useRef(onOpen)
  const closeDrawer = useRef(onClose)
  const directRightRef = useRef(directRight)
  const swallowClick = useRef(false)
  useEffect(() => { reveal.current = onReveal }, [onReveal])
  useEffect(() => { openDrawer.current = onOpen; closeDrawer.current = onClose }, [onOpen, onClose])
  useEffect(() => { directRightRef.current = directRight }, [directRight])
  useEffect(() => { openRef.current = open }, [open])
  useEffect(() => { enabledRef.current = enabled }, [enabled])

  const widthOf = (side: DrawerSide) =>
    (side === 'left' ? leftDrawerRef.current : rightDrawerRef.current)?.getBoundingClientRect().width ?? 0
  const offset = (origin: Drag & { side: DrawerSide }, x: number) =>
    Math.min(origin.width, Math.max(0, origin.origin + (x - origin.startX) * direction(origin.side)))
  const velocity = (origin: Drag & { side: DrawerSide }) => {
    const last = origin.samples[origin.samples.length - 1]
    const first = origin.samples.find((sample) => last.t - sample.t <= VELOCITY_WINDOW) ?? origin.samples[0]
    return (last.x - first.x) * direction(origin.side) / Math.max(1, last.t - first.t)
  }

  return {
    dragging, shellRef, leftDrawerRef, rightDrawerRef,
    touchHandlers: {
      onTouchStart(event: TouchEvent<HTMLDivElement>) {
        if (!enabledRef.current) {
          drag.current = null
          return
        }
        // With no drawer open, desktop icons own their whole touch sequence so the shell never
        // starts moving before the icon's hold threshold. While a drawer is open a horizontal
        // swipe must still close it, even when it starts on an icon; a lifted icon drag shields
        // its own touch moves, so the drawer never sees them.
        if (!openRef.current && event.target instanceof Element && event.target.closest('.app-tile')) {
          drag.current = null
          return
        }
        const item = event.changedTouches[0]
        const side = openRef.current
        const width = side ? widthOf(side) : Math.max(widthOf('left'), widthOf('right'))
        swallowClick.current = false
        drag.current = width && event.touches.length === 1
          ? { id: item.identifier, startX: item.clientX, startY: item.clientY, side,
              origin: side ? width : 0, width: side ? width : 0, dragging: null, samples: [] }
          : null
      },
      onTouchMove(event: TouchEvent<HTMLDivElement>) {
        const origin = drag.current
        const item = origin && Array.from(event.changedTouches).find((touch) => touch.identifier === origin.id)
        if (!origin || !item) return
        const dx = item.clientX - origin.startX
        if (origin.direct) {
          origin.samples.push({ x: item.clientX, t: event.timeStamp })
          return
        }
        if (origin.dragging === null) {
          const dy = item.clientY - origin.startY
          if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
          if (Math.abs(dx) <= Math.abs(dy)) {
            origin.dragging = false
            return
          }
          const side = origin.side ?? (dx > 0 ? 'left' : 'right')
          const width = origin.side ? origin.width : widthOf(side)
          if (!width) {
            origin.dragging = false
            return
          }
          if (!origin.side && side === 'left' && directRightRef.current?.enabled()) {
            origin.side = side
            origin.width = width
            origin.dragging = false
            origin.direct = true
            origin.samples.push({ x: item.clientX, t: event.timeStamp })
            return
          }
          origin.side = side
          origin.width = width
          origin.dragging = true
          setDragging(side)
          reveal.current()
        }
        if (!origin.dragging || !origin.side) return
        origin.samples.push({ x: item.clientX, t: event.timeStamp })
        const side = origin.side
        shellRef.current?.style.setProperty(side === 'left' ? '--left-drag' : '--right-drag',
          `${offset(origin as Drag & { side: DrawerSide }, item.clientX)}px`)
      },
      onTouchEnd(event: TouchEvent<HTMLDivElement>) {
        const origin = drag.current
        drag.current = null
        setDragging(undefined)
        const item = origin && Array.from(event.changedTouches).find((touch) => touch.identifier === origin.id)
        if (!origin || !item) return
        if (origin.direct && origin.side) {
          const current = offset(origin as Drag & { side: DrawerSide }, item.clientX)
          const flung = velocity(origin as Drag & { side: DrawerSide })
          if (flung > FLING || (flung >= -FLING && current > origin.width / 2)) {
            directRightRef.current?.run()
          }
          return
        }
        if (origin.dragging && origin.side) {
          const side = origin.side
          const current = offset(origin as Drag & { side: DrawerSide }, item.clientX)
          const flung = velocity(origin as Drag & { side: DrawerSide })
          if (flung > FLING || (flung >= -FLING && current > origin.width / 2)) openDrawer.current(side)
          else closeDrawer.current()
        } else if (origin.dragging === null && origin.side) {
          // A tap on the chat strip outside the open drawer closes it.
          const shellWidth = shellRef.current?.clientWidth ?? 0
          const outside = origin.side === 'left' ? origin.startX > origin.width : origin.startX < shellWidth - origin.width
          if (outside) {
            swallowClick.current = true
            closeDrawer.current()
          }
        }
      },
      onTouchCancel() {
        drag.current = null
        setDragging(undefined)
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
