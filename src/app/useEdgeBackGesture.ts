import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { backLayerCount, runBack } from './backGesture'
import { drawerSideOf, edgeGestureOf } from './shellMachine'
import type { EdgeGestureAction, ShellEvent, ShellState } from './shellMachine'
import type { DrawerSide } from './useDrawerGesture'

type EdgeAction = EdgeGestureAction | { kind: 'back' }

interface ActiveEdgeDrag {
  action: EdgeAction
  side?: DrawerSide
  width: number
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
export function useEdgeBackGesture({ shellRef, leftDrawerRef, rightDrawerRef, stateRef, applyShell, onDrag }: {
  shellRef: RefObject<HTMLDivElement | null>
  leftDrawerRef: RefObject<HTMLElement | null>
  rightDrawerRef: RefObject<HTMLElement | null>
  stateRef: RefObject<ShellState>
  applyShell: (event: ShellEvent) => void
  onDrag?: () => void
}): DrawerSide | undefined {
  const [dragging, setDragging] = useState<DrawerSide>()
  const dragRef = useRef<ActiveEdgeDrag | undefined>(undefined)

  useEffect(() => {
    const paint = (rawProgress: unknown) => {
      const current = dragRef.current
      const shell = shellRef.current
      if (!current?.side || !shell || !current.width) return
      const progress = typeof rawProgress === 'number' ? Math.min(1, Math.max(0, rawProgress)) : 0
      const offset = (current.action.kind === 'open' ? progress : 1 - progress) * current.width
      const side = current.side
      shell.dataset[side === 'left' ? 'leftDrawer' : 'rightDrawer'] = 'dragging'
      shell.style.setProperty(side === 'left' ? '--left-drag' : '--right-drag', `${offset}px`)
      onDrag?.()
    }
    const clearStyle = () => {
      const shell = shellRef.current
      shell?.style.removeProperty('--left-drag')
      shell?.style.removeProperty('--right-drag')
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
            dragRef.current = { action, side: action.side, width }
            setDragging(action.side)
            paint(detail?.progress)
            return
          }
          dragRef.current = { action: { kind: 'none' }, width: 0 }
          return
        }
        dragRef.current = { action, width: 0 }
        return
      }
      if (!dragRef.current) return
      if (phase === 'progress') {
        paint(detail?.progress)
        return
      }
      if (phase === 'cancel') {
        dragRef.current = undefined
        setDragging(undefined)
        requestAnimationFrame(() => onDrag?.())
        return
      }
      if (phase === 'press') {
        const action = dragRef.current.action
        dragRef.current = undefined
        setDragging(undefined)
        if (action.kind === 'back') runBack()
        else if (action.kind === 'open') applyShell({ type: action.side === 'left' ? 'open-desktop' : 'open-tasks' })
        else if (action.kind === 'close') applyShell({ type: 'close-drawer' })
        requestAnimationFrame(() => onDrag?.())
      }
    }
    window.addEventListener('craft:back-gesture', handle)
    return () => {
      window.removeEventListener('craft:back-gesture', handle)
      dragRef.current = undefined
      clearStyle()
    }
  }, [applyShell, leftDrawerRef, rightDrawerRef, shellRef, stateRef, onDrag])

  return dragging
}
