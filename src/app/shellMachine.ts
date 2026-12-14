/** Pure navigation state of the host shell: the left desktop pane, middle chat, right development
 *  pane, a work-session progress page over them, and the native App preview that can be visible
 *  or detached behind the chat WebView. Native events and UI actions are the only transitions. */
export type ShellPane = 'chat' | 'desktop' | 'tasks'
export type PreviewStatus = 'closed' | 'visible' | 'hidden'
export type PreviewDragDirection = 'desktop' | 'chat'

/** Native preview drag paints its destination pane underneath while the finger holds it. */
export interface PreviewDrag {
  direction: PreviewDragDirection
  originPane: ShellPane
}

export interface ShellState {
  pane: ShellPane
  /** App whose work-session page covers the pane; closing it returns to `pane`. */
  progressAppId?: string
  preview: PreviewStatus
  previewDrag?: PreviewDrag
}

export type ShellEvent =
  | { type: 'open-desktop' }
  | { type: 'open-tasks' }
  | { type: 'close-drawer' }
  | { type: 'open-progress'; appId: string }
  | { type: 'close-progress' }
  /** The App preview is attached and covers the chat WebView. */
  | { type: 'preview-visible' }
  /** The App preview stays alive detached behind the revealed chat pane. */
  | { type: 'preview-hidden' }
  /** The App preview was destroyed; `reveal` names a pane the native close also revealed. */
  | { type: 'preview-closed'; reveal?: 'chat' | 'desktop' }
  /** Resuming a hidden preview failed; no App renderer remains. */
  | { type: 'preview-lost' }
  /** The visible App began following a horizontal drag toward one adjacent pane. */
  | { type: 'preview-drag-start'; direction: PreviewDragDirection }
  /** The drag snapped back to the visible App. */
  | { type: 'preview-drag-cancel' }

export type ShellCommand = { type: 'resume-preview' }

export interface ShellTransition {
  state: ShellState
  commands: ShellCommand[]
}

export const INITIAL_SHELL: ShellState = {
  pane: 'chat',
  preview: 'closed',
}

const unchanged = (state: ShellState): ShellTransition => ({ state, commands: [] })

const withoutProgress = (state: ShellState): ShellState => ({
  pane: state.pane,
  preview: state.preview,
})

const withoutOverlays = (state: ShellState): ShellState => ({
  pane: state.pane,
  preview: state.preview,
})

/** The drawer visible for the current state; progress pages cover the panes so no drawer shows. */
export function drawerSideOf(state: ShellState): 'left' | 'right' | undefined {
  if (state.progressAppId !== undefined) return undefined
  if (state.pane === 'desktop') return 'left'
  if (state.pane === 'tasks') return 'right'
  return undefined
}

/** A rightward swipe on the chat returns to the App detached behind it instead of opening the desktop. */
export const resumesHiddenApp = (state: ShellState): boolean =>
  state.pane === 'chat' && state.progressAppId === undefined && state.preview === 'hidden'

export type EdgeGestureAction =
  | { kind: 'open'; side: 'left' | 'right' }
  | { kind: 'close'; side: 'left' | 'right' }
  | { kind: 'resume' }
  | { kind: 'none' }

/** System edge back gestures map to the same horizontal pane gesture as a finger swipe:
 *  a left-edge inward (rightward) drag moves toward the desktop, a right-edge inward
 *  (leftward) drag moves toward the chat or development drawer. */
export function edgeGestureOf(state: ShellState, edge: 'left' | 'right'): EdgeGestureAction {
  if (state.progressAppId !== undefined || state.preview === 'visible') return { kind: 'none' }
  if (state.pane === 'chat') {
    if (edge === 'left') return resumesHiddenApp(state) ? { kind: 'resume' } : { kind: 'open', side: 'left' }
    return { kind: 'open', side: 'right' }
  }
  if (state.pane === 'desktop') return edge === 'right' ? { kind: 'close', side: 'left' } : { kind: 'none' }
  return edge === 'left' ? { kind: 'close', side: 'right' } : { kind: 'none' }
}

export function transitionShell(state: ShellState, event: ShellEvent): ShellTransition {
  switch (event.type) {
    case 'open-desktop': {
      if (state.progressAppId !== undefined || state.preview === 'visible' || state.pane !== 'chat') return unchanged(state)
      if (resumesHiddenApp(state)) return { state, commands: [{ type: 'resume-preview' }] }
      return { state: { ...state, pane: 'desktop' }, commands: [] }
    }
    case 'open-tasks': {
      // Drawers are siblings: a gesture from the chat opens one, a reverse drag closes it.
      if (state.pane !== 'chat' || state.progressAppId !== undefined || state.preview === 'visible') return unchanged(state)
      return { state: { ...state, pane: 'tasks' }, commands: [] }
    }
    case 'close-drawer': {
      if (state.pane === 'chat' || state.progressAppId !== undefined) return unchanged(state)
      return { state: { ...state, pane: 'chat' }, commands: [] }
    }
    case 'open-progress': {
      if (state.preview === 'visible' || state.progressAppId === event.appId) return unchanged(state)
      return { state: { ...state, progressAppId: event.appId }, commands: [] }
    }
    case 'close-progress': {
      if (state.progressAppId === undefined) return unchanged(state)
      return { state: withoutProgress(state), commands: [] }
    }
    case 'preview-visible': {
      if (state.preview === 'visible' && state.progressAppId === undefined && !state.previewDrag) return unchanged(state)
      return {
        state: { ...withoutOverlays(state), preview: 'visible' },
        commands: [],
      }
    }
    case 'preview-hidden': {
      return {
        state: { ...withoutOverlays(state), pane: 'chat', preview: 'hidden' },
        commands: [],
      }
    }
    case 'preview-closed': {
      const closed: ShellState = { ...withoutOverlays(state), preview: 'closed' }
      if (event.reveal === 'desktop') return { state: { ...closed, pane: 'desktop' }, commands: [] }
      if (event.reveal === 'chat') return { state: { ...closed, pane: 'chat' }, commands: [] }
      return { state: closed, commands: [] }
    }
    case 'preview-lost': {
      if (state.preview === 'closed' && !state.previewDrag) return unchanged(state)
      return { state: { ...state, preview: 'closed', previewDrag: undefined }, commands: [] }
    }
    case 'preview-drag-start': {
      if (state.preview !== 'visible' || state.progressAppId !== undefined) return unchanged(state)
      const originPane = state.previewDrag?.originPane ?? state.pane
      const pane: ShellPane = event.direction === 'desktop' ? 'desktop' : 'chat'
      if (state.pane === pane && state.previewDrag?.direction === event.direction) return unchanged(state)
      return {
        state: { ...state, pane, previewDrag: { direction: event.direction, originPane } },
        commands: [],
      }
    }
    case 'preview-drag-cancel': {
      if (!state.previewDrag) return unchanged(state)
      if (state.preview !== 'visible') {
        return { state: { ...state, previewDrag: undefined }, commands: [] }
      }
      return {
        state: { ...state, pane: state.previewDrag.originPane, previewDrag: undefined },
        commands: [],
      }
    }
  }
}
