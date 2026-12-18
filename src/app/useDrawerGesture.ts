import { useEffect, useRef } from 'react'
import type { MouseEvent, TouchEvent } from 'react'
import { direction, trackMotion } from './trackMotion'

export type DrawerSide = 'left' | 'right'

/** Horizontal travel before a touch becomes a drawer drag; a vertical start stays the list's scroll. */
const LOCK = 10
/** A release faster than this, in px per ms, wins over how far the drag went. */
const FLING = 0.5
/** The release velocity is measured over this many ms before the finger lifted. */
const VELOCITY_WINDOW = 100

interface Drag {
  id: number
  startY: number
  /** The drawer that was committed when the touch began; undefined when chat was current. */
  open?: DrawerSide
  /** The column being dragged: the open drawer's, or the first horizontal movement's. */
  side?: DrawerSide
  /** How far that column is pulled in where the drag took it over, from 0 to its width. */
  offset: number
  /** The finger position `offset` was taken at; the drag then follows the finger from there. */
  baseX: number
  width: number
  dragging: boolean | null
  samples: { x: number; t: number }[]
}

type Held = Drag & { side: DrawerSide; width: number }

/** Three persistent columns form one plane. A rightward drag opens the desktop, a leftward drag
 *  opens development; the reverse drag returns to chat. Child pages never change this rule.
 *  The shell state machine owns the settled column; the track's transform is written directly so
 *  the drag follows the finger on the compositor. */
export function useDrawerGesture({ open, enabled = true, onReveal, onOpen, onClose, onDrag }: {
  open?: DrawerSide
  enabled?: boolean
  onReveal: () => void
  onOpen: (side: DrawerSide) => void
  onClose: () => void
  onDrag?: () => void
}) {
  const shellRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const leftDrawerRef = useRef<HTMLElement>(null)
  const rightDrawerRef = useRef<HTMLElement>(null)
  const openRef = useRef(open)
  const enabledRef = useRef(enabled)
  const drag = useRef<Drag | null>(null)
  const reveal = useRef(onReveal)
  const openDrawer = useRef(onOpen)
  const closeDrawer = useRef(onClose)
  const dragFrame = useRef(onDrag)
  const swallowClick = useRef(false)
  useEffect(() => { reveal.current = onReveal }, [onReveal])
  useEffect(() => { openDrawer.current = onOpen; closeDrawer.current = onClose }, [onOpen, onClose])
  useEffect(() => { dragFrame.current = onDrag }, [onDrag])
  useEffect(() => { openRef.current = open }, [open])
  useEffect(() => { enabledRef.current = enabled }, [enabled])

  const widthOf = (side: DrawerSide) =>
    (side === 'left' ? leftDrawerRef.current : rightDrawerRef.current)?.getBoundingClientRect().width ?? 0
  const offset = (origin: Held, x: number) =>
    Math.min(origin.width, Math.max(0, origin.offset + (x - origin.baseX) * direction(origin.side)))
  const velocity = (origin: Held) => {
    const last = origin.samples[origin.samples.length - 1]
    if (!last) return 0
    const first = origin.samples.find((sample) => last.t - sample.t <= VELOCITY_WINDOW) ?? origin.samples[0]
    return (last.x - first.x) * direction(origin.side) / Math.max(1, last.t - first.t)
  }

  return {
    shellRef, trackRef, leftDrawerRef, rightDrawerRef,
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
        swallowClick.current = false
        drag.current = event.touches.length === 1
          ? { id: item.identifier, startY: item.clientY, open: openRef.current, offset: 0, baseX: item.clientX,
              width: 0, dragging: null, samples: [] }
          : null
      },
      onTouchMove(event: TouchEvent<HTMLDivElement>) {
        const origin = drag.current
        const item = origin && Array.from(event.changedTouches).find((touch) => touch.identifier === origin.id)
        if (!origin || !item) return
        if (origin.dragging === null) {
          const dy = item.clientY - origin.startY
          if (Math.abs(dy) >= LOCK && Math.abs(dy) > Math.abs(item.clientX - origin.baseX)) {
            origin.dragging = false
            return
          }
          if (Math.abs(item.clientX - origin.baseX) < LOCK || Math.abs(item.clientX - origin.baseX) <= Math.abs(dy)) return
          // A track still settling is taken over where it is; one at rest starts from its column.
          const track = trackRef.current
          const held = track ? trackMotion.grab(track) : undefined
          const side = held?.side ?? origin.open ?? (item.clientX > origin.baseX ? 'left' : 'right')
          const width = widthOf(side)
          if (!track || !width) {
            origin.dragging = false
            if (track) track.style.transition = ''
            return
          }
          origin.side = side
          origin.width = width
          origin.offset = held ? held.x * direction(side) : origin.open ? width : 0
          origin.baseX = item.clientX
          origin.dragging = true
          reveal.current()
        }
        if (!origin.dragging || !origin.side) return
        origin.samples.push({ x: item.clientX, t: event.timeStamp })
        if (trackRef.current) trackMotion.drag(trackRef.current, offset(origin as Held, item.clientX) * direction(origin.side))
        dragFrame.current?.()
      },
      onTouchEnd(event: TouchEvent<HTMLDivElement>) {
        const origin = drag.current
        drag.current = null
        const item = origin && Array.from(event.changedTouches).find((touch) => touch.identifier === origin.id)
        if (!origin || !item) return
        if (origin.dragging && origin.side && trackRef.current) {
          const side = origin.side
          const track = trackRef.current
          const held = origin as Held
          const current = offset(held, item.clientX)
          // The lift itself is the last sample: a finger that rested before it releases at rest.
          held.samples.push({ x: item.clientX, t: event.timeStamp })
          const speed = velocity(held)
          const opens = speed > FLING || (speed >= -FLING && current > held.width / 2)
          if (opens) openDrawer.current(side)
          else closeDrawer.current()
          // The committed column's own transform is the destination; the animation only leads there.
          trackMotion.settle(track, current, opens ? held.width : 0, side, opens ? speed : -speed, dragFrame.current)
        } else if (origin.dragging === null && origin.open) {
          // A tap on the chat strip outside the open drawer closes it.
          const shellWidth = shellRef.current?.clientWidth ?? 0
          const outside = origin.open === 'left' ? item.clientX > widthOf('left') : item.clientX < shellWidth - widthOf('right')
          if (outside) {
            swallowClick.current = true
            closeDrawer.current()
          }
        }
      },
      onTouchCancel() {
        const origin = drag.current
        drag.current = null
        if (origin?.dragging && origin.side && trackRef.current) {
          const side = origin.side
          const last = origin.samples[origin.samples.length - 1]
          const current = offset(origin as Held, last?.x ?? origin.baseX)
          trackMotion.settle(trackRef.current, current, origin.open === side ? origin.width : 0, side, 0, dragFrame.current)
        } else {
          requestAnimationFrame(() => dragFrame.current?.())
        }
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
