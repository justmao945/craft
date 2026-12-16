/** Pure navigation state of three persistent columns. The desktop owns the native App child,
 *  development owns its work-session child, and changing columns never destroys either child. */
export type ShellPane = 'chat' | 'desktop' | 'tasks'
/** Native renderer state. Hidden means retained inside the off-screen desktop column. */
export type PreviewStatus = 'closed' | 'visible' | 'hidden'

export interface ShellState {
  pane: ShellPane
  /** Work session inside the development column; retained while another column is current. */
  progressAppId?: string
  /** App inside the desktop column; only the desktop column can make it visible. */
  preview: PreviewStatus
  /** A touch started in the native App is moving the whole chat WebView. */
  previewDragging: boolean
}

export type ShellEvent =
  | { type: 'open-desktop' }
  | { type: 'open-tasks' }
  | { type: 'close-drawer' }
  | { type: 'open-progress'; appId: string }
  | { type: 'close-progress' }
  | { type: 'preview-visible' }
  | { type: 'preview-hidden' }
  | { type: 'preview-closed'; reveal?: 'chat' | 'desktop' }
  | { type: 'preview-lost' }
  | { type: 'preview-drag-start' }
  | { type: 'preview-drag-cancel' }
  | { type: 'preview-drag-end' }

export type ShellCommand = { type: 'resume-preview' } | { type: 'hide-preview' }

export interface ShellTransition {
  state: ShellState
  commands: ShellCommand[]
}

export const INITIAL_SHELL: ShellState = {
  pane: 'chat',
  preview: 'closed',
  previewDragging: false,
}

const unchanged = (state: ShellState): ShellTransition => ({ state, commands: [] })

/** The side column visible for the current state, including while it shows its child page. */
export function drawerSideOf(state: ShellState): 'left' | 'right' | undefined {
  if (state.pane === 'desktop') return 'left'
  if (state.pane === 'tasks') return 'right'
  return undefined
}

export type EdgeGestureAction =
  | { kind: 'open'; side: 'left' | 'right' }
  | { kind: 'close'; side: 'left' | 'right' }
  | { kind: 'none' }

/** System edge Back mirrors the same column drag as an in-content swipe. A visible native App
 *  owns its edge gestures and forwards only the allowed desktop-to-chat direction itself. */
export function edgeGestureOf(state: ShellState, edge: 'left' | 'right'): EdgeGestureAction {
  if (state.preview === 'visible' && state.pane === 'desktop') return { kind: 'none' }
  if (state.pane === 'chat') return { kind: 'open', side: edge === 'left' ? 'left' : 'right' }
  if (state.pane === 'desktop') return edge === 'right' ? { kind: 'close', side: 'left' } : { kind: 'none' }
  return edge === 'left' ? { kind: 'close', side: 'right' } : { kind: 'none' }
}

export function transitionShell(state: ShellState, event: ShellEvent): ShellTransition {
  switch (event.type) {
    case 'open-desktop': {
      if (state.pane !== 'chat') return unchanged(state)
      const resume = state.preview === 'hidden'
      return {
        state: { ...state, pane: 'desktop', preview: resume ? 'visible' : state.preview, previewDragging: false },
        commands: resume ? [{ type: 'resume-preview' }] : [],
      }
    }
    case 'open-tasks': {
      if (state.pane !== 'chat') return unchanged(state)
      return { state: { ...state, pane: 'tasks', previewDragging: false }, commands: [] }
    }
    case 'close-drawer': {
      if (state.pane === 'chat') return unchanged(state)
      const hide = state.pane === 'desktop' && state.preview === 'visible'
      return {
        state: { ...state, pane: 'chat', preview: hide ? 'hidden' : state.preview, previewDragging: false },
        commands: hide ? [{ type: 'hide-preview' }] : [],
      }
    }
    case 'open-progress': {
      if (state.pane === 'tasks' && state.progressAppId === event.appId) return unchanged(state)
      const hide = state.pane === 'desktop' && state.preview === 'visible'
      return {
        state: {
          ...state,
          pane: 'tasks',
          progressAppId: event.appId,
          preview: hide ? 'hidden' : state.preview,
          previewDragging: false,
        },
        commands: hide ? [{ type: 'hide-preview' }] : [],
      }
    }
    case 'close-progress': {
      if (state.progressAppId === undefined) return unchanged(state)
      return { state: { ...state, progressAppId: undefined }, commands: [] }
    }
    case 'preview-visible':
      return { state: { ...state, pane: 'desktop', preview: 'visible', previewDragging: false }, commands: [] }
    case 'preview-hidden':
      return { state: { ...state, pane: 'chat', preview: 'hidden', previewDragging: false }, commands: [] }
    case 'preview-closed': {
      const closed: ShellState = { ...state, preview: 'closed', previewDragging: false }
      if (event.reveal) return { state: { ...closed, pane: event.reveal }, commands: [] }
      return { state: closed, commands: [] }
    }
    case 'preview-lost':
      return { state: { ...state, preview: 'closed', previewDragging: false }, commands: [] }
    case 'preview-drag-start':
      if (state.pane !== 'desktop' || state.preview !== 'visible') return unchanged(state)
      // Chat must be inside the WebView's own clip before native translation can reveal it.
      return { state: { ...state, pane: 'chat', previewDragging: true }, commands: [] }
    case 'preview-drag-cancel':
      if (!state.previewDragging) return unchanged(state)
      // Keep the no-transition flag until native has reset its offsets and the host is synchronized.
      return { state: { ...state, pane: 'desktop', previewDragging: true }, commands: [] }
    case 'preview-drag-end':
      if (!state.previewDragging) return unchanged(state)
      return { state: { ...state, previewDragging: false }, commands: [] }
  }
}
