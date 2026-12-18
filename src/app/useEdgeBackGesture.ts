import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { backLayerCount, runBack } from './backGesture'
import { drawerSideOf, edgeGestureOf } from './shellMachine'
import type { EdgeGestureAction, ShellEvent, ShellState } from './shellMachine'
import { direction, trackMotion } from './trackMotion'
import type { DrawerSide } from './useDrawerGesture'

type EdgeAction = EdgeGestureAction | { kind: 'back' }

interface ActiveEdgeDrag {
  action: EdgeAction
  side?: DrawerSide
  width: number
  /** How far the column is pulled in, from 0 to its width. */
  offset: number
}

interface EdgeDetail {
  phase?: unknown
  edge?: unknown
  progress?: unknown
}

/**
 * Drives the shell's drawer from the system Back gesture. Predictive back delivers progress
 * and the swiped edge; the action mirrors a middle swipe (left edge = rightward = desktop,
 * right edge = leftward = chat/development), and overlays still receive plain Back.
 */
export function useEdgeBackGesture({ shellRef, trackRef, leftDrawerRef, rightDrawerRef, stateRef, applyShell, onDrag }: {
  shellRef: RefObject<HTMLDivElement | null>
  trackRef: RefObject<HTMLDivElement | null>
  leftDrawerRef: RefObject<HTMLElement | null>
  rightDrawerRef: RefObject<HTMLElement | null>
  stateRef: RefObject<ShellState>
  applyShell: (event: ShellEvent) => void
  onDrag?: () => void
}) {
  const dragRef = useRef<ActiveEdgeDrag | undefined>(undefined)

  useEffect(() => {
    const paint = (current: ActiveEdgeDrag, rawProgress: unknown) => {
      const track = trackRef.current
      if (!current.side || !track) return
      const progress = typeof rawProgress === 'number' ? Math.min(1, Math.max(0, rawProgress)) : 0
      current.offset = (current.action.kind === 'open' ? progress : 1 - progress) * current.width
      trackMotion.drag(track, current.offset * direction(current.side))
      onDrag?.()
    }
    /** A release without speed: the system reports none. `open` is where the gesture is heading. */
    const settle = (current: ActiveEdgeDrag | undefined, open: boolean, after?: () => void) => {
      if (!current?.side || !trackRef.current) return
      trackMotion.settle(trackRef.current, current.offset, open ? current.width : 0, current.side, 0, after)
    }
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<EdgeDetail | undefined>).detail
      const phase = detail?.phase
      if (phase === 'start') {
        const edge = detail?.edge === 'right' ? 'right' : 'left'
        const state = stateRef.current
        const drawer = drawerSideOf(state)
        // The shell's single Back layer owns both a column and its child. Subtract that layer;
        // actual overlays (folders, menus, confirmations) still take priority over an edge drag.
        const overlays = backLayerCount() - (drawer ? 1 : 0)
        const action: EdgeAction = overlays > 0 ? { kind: 'back' } : edgeGestureOf(state, edge)
        if (action.kind === 'open' || action.kind === 'close') {
          const element = action.side === 'left' ? leftDrawerRef.current : rightDrawerRef.current
          const width = element?.getBoundingClientRect().width ?? shellRef.current?.clientWidth ?? 0
          if (width > 0) {
            dragRef.current = { action, side: action.side, width, offset: 0 }
            paint(dragRef.current, detail?.progress)
            return
          }
        }
        dragRef.current = { action, width: 0, offset: 0 }
        return
      }
      const current = dragRef.current
      if (!current) return
      if (phase === 'progress') {
        paint(current, detail?.progress)
        return
      }
      if (phase === 'cancel') {
        dragRef.current = undefined
        // Back to the column that was current: closed for a drag that was opening, open for one closing.
        settle(current, current.action.kind === 'close', onDrag)
        return
      }
      if (phase === 'press') {
        const action = current.action
        dragRef.current = undefined
        if (action.kind === 'back') runBack()
        else if (action.kind === 'open') applyShell({ type: action.side === 'left' ? 'open-desktop' : 'open-tasks' })
        else if (action.kind === 'close') applyShell({ type: 'close-drawer' })
        settle(current, action.kind === 'open', onDrag)
      }
    }
    window.addEventListener('craft:back-gesture', handle)
    return () => {
      window.removeEventListener('craft:back-gesture', handle)
      dragRef.current = undefined
      trackMotion.stop()
    }
  }, [applyShell, leftDrawerRef, rightDrawerRef, shellRef, trackRef, stateRef, onDrag])
}
