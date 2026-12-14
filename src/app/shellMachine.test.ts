import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { INITIAL_SHELL, drawerSideOf, edgeGestureOf, resumesHiddenApp, transitionShell } from './shellMachine.ts'
import type { ShellCommand, ShellEvent, ShellState } from './shellMachine.ts'

function run(initial: ShellState, ...events: ShellEvent[]) {
  let state = initial
  const commands: ShellCommand[] = []
  for (const event of events) {
    const result = transitionShell(state, event)
    state = result.state
    commands.push(...result.commands)
  }
  return { state, commands }
}

describe('shell state machine', () => {
  it('switches between the chat and the two drawers and keeps them exclusive', () => {
    const desktop = run(INITIAL_SHELL, { type: 'open-desktop' })
    assert.equal(desktop.state.pane, 'desktop')
    assert.equal(drawerSideOf(desktop.state), 'left')

    const tasksFromDesktop = run(desktop.state, { type: 'open-tasks' })
    assert.equal(tasksFromDesktop.state, desktop.state)

    const backToChat = run(desktop.state, { type: 'close-drawer' })
    assert.equal(backToChat.state.pane, 'chat')
    assert.equal(drawerSideOf(backToChat.state), undefined)

    const tasks = run(INITIAL_SHELL, { type: 'open-tasks' })
    assert.equal(drawerSideOf(tasks.state), 'right')
    assert.deepEqual(tasks.commands, [])
  })

  it('resumes a hidden App on a rightward swipe from chat instead of showing the desktop', () => {
    const hidden = run(INITIAL_SHELL, { type: 'preview-hidden' })
    assert.equal(hidden.state.preview, 'hidden')
    assert.equal(resumesHiddenApp(hidden.state), true)

    const resumed = run(hidden.state, { type: 'open-desktop' })
    assert.equal(resumed.state.pane, 'chat')
    assert.equal(resumed.state.preview, 'hidden')
    assert.deepEqual(resumed.commands, [{ type: 'resume-preview' }])

    const visible = run(resumed.state, { type: 'preview-visible' })
    assert.equal(visible.state.preview, 'visible')
    assert.equal(visible.state.pane, 'chat')
    assert.equal(resumesHiddenApp(visible.state), false)

    const tasks = run(hidden.state, { type: 'open-tasks' })
    assert.equal(tasks.state.pane, 'tasks')
    assert.equal(tasks.state.preview, 'hidden')
    const chat = run(tasks.state, { type: 'close-drawer' })
    assert.equal(chat.state.pane, 'chat')
    assert.equal(chat.state.preview, 'hidden')
    assert.deepEqual(chat.commands, [])
  })

  it('closes the App when swiping right to the desktop and keeps it closed after visiting chat', () => {
    const closedToDesktop = run(INITIAL_SHELL, { type: 'preview-visible' }, { type: 'preview-closed', reveal: 'desktop' })
    assert.equal(closedToDesktop.state.pane, 'desktop')
    assert.equal(closedToDesktop.state.preview, 'closed')
    assert.deepEqual(closedToDesktop.commands, [])

    const chat = run(closedToDesktop.state, { type: 'close-drawer' })
    assert.equal(chat.state.pane, 'chat')
    assert.equal(chat.state.preview, 'closed')
    assert.equal(resumesHiddenApp(chat.state), false)
    assert.deepEqual(chat.commands, [])

    const desktopAgain = run(chat.state, { type: 'open-desktop' })
    assert.equal(desktopAgain.state.pane, 'desktop')
    assert.equal(desktopAgain.state.preview, 'closed')
    assert.deepEqual(desktopAgain.commands, [])

    const desktopOpen = run(INITIAL_SHELL, { type: 'open-desktop' })
    const appVisible = run(desktopOpen.state, { type: 'preview-visible' })
    assert.equal(appVisible.state.pane, 'desktop')
    assert.equal(appVisible.state.preview, 'visible')
  })

  it('paints the drag destination pane under a visible App and restores on cancel', () => {
    const app = run(INITIAL_SHELL, { type: 'preview-visible' })
    const draggingDesktop = run(app.state, { type: 'preview-drag-start', direction: 'desktop' })
    assert.equal(draggingDesktop.state.pane, 'desktop')
    assert.equal(draggingDesktop.state.preview, 'visible')
    assert.deepEqual(draggingDesktop.state.previewDrag, { direction: 'desktop', originPane: 'chat' })
    assert.equal(drawerSideOf(draggingDesktop.state), 'left')

    const cancelled = run(draggingDesktop.state, { type: 'preview-drag-cancel' })
    assert.equal(cancelled.state.pane, 'chat')
    assert.equal(cancelled.state.previewDrag, undefined)

    const draggingChat = run(cancelled.state, { type: 'preview-drag-start', direction: 'chat' })
    assert.equal(draggingChat.state.pane, 'chat')
    assert.equal(draggingChat.state.previewDrag?.direction, 'chat')

    const hidden = run(draggingChat.state, { type: 'preview-hidden' })
    assert.equal(hidden.state.preview, 'hidden')
    assert.equal(hidden.state.previewDrag, undefined)

    const again = run(cancelled.state, { type: 'preview-drag-start', direction: 'desktop' })
    const closed = run(again.state, { type: 'preview-closed', reveal: 'desktop' })
    assert.equal(closed.state.pane, 'desktop')
    assert.equal(closed.state.preview, 'closed')
    assert.equal(closed.state.previewDrag, undefined)

    const fromDesktop = run(INITIAL_SHELL, { type: 'open-desktop' }, { type: 'preview-visible' })
    const backToChat = run(fromDesktop.state, { type: 'preview-drag-start', direction: 'chat' })
    assert.equal(backToChat.state.pane, 'chat')
    const desktopBack = run(backToChat.state, { type: 'preview-drag-cancel' })
    assert.equal(desktopBack.state.pane, 'desktop')
    assert.equal(desktopBack.state.previewDrag, undefined)
  })

  it('keeps the return pane behind a progress page and returns there on close', () => {
    const tasks = run(INITIAL_SHELL, { type: 'open-tasks' })
    const progress = run(tasks.state, { type: 'open-progress', appId: 'app-1' })
    assert.equal(progress.state.pane, 'tasks')
    assert.equal(progress.state.progressAppId, 'app-1')
    assert.equal(drawerSideOf(progress.state), undefined)

    const ignored = run(progress.state, { type: 'open-desktop' })
    assert.equal(ignored.state, progress.state)

    const back = run(progress.state, { type: 'close-progress' })
    assert.equal(back.state.pane, 'tasks')
    assert.equal(back.state.progressAppId, undefined)
    assert.equal(drawerSideOf(back.state), 'right')
  })

  it('clears the progress page when an App becomes visible or returns to a pane', () => {
    const progress = run(INITIAL_SHELL, { type: 'open-progress', appId: 'app-1' })
    const visible = run(progress.state, { type: 'preview-visible' })
    assert.equal(visible.state.preview, 'visible')
    assert.equal(visible.state.progressAppId, undefined)

    const hiddenChat = run(progress.state, { type: 'preview-hidden' })
    assert.equal(hiddenChat.state.pane, 'chat')
    assert.equal(hiddenChat.state.preview, 'hidden')
    assert.equal(hiddenChat.state.progressAppId, undefined)
  })

  it('keeps the pane on a hidden close and reveals a requested pane on a visible close', () => {
    const hidden = run(INITIAL_SHELL, { type: 'preview-hidden' })
    const discarded = run(hidden.state, { type: 'preview-closed' })
    assert.equal(discarded.state.pane, 'chat')
    assert.equal(discarded.state.preview, 'closed')

    const toDesktop = run(INITIAL_SHELL, { type: 'preview-visible' }, { type: 'preview-closed', reveal: 'desktop' })
    assert.equal(toDesktop.state.pane, 'desktop')
    assert.equal(toDesktop.state.preview, 'closed')

    const progress = run(INITIAL_SHELL, { type: 'open-progress', appId: 'app-1' })
    const toChat = run(progress.state, { type: 'preview-closed', reveal: 'chat' })
    assert.equal(toChat.state.pane, 'chat')
    assert.equal(toChat.state.progressAppId, undefined)
  })

  it('forgets a hidden preview after a failed resume', () => {
    const hidden = run(INITIAL_SHELL, { type: 'preview-hidden' })
    const lost = run(hidden.state, { type: 'preview-lost' })
    assert.equal(lost.state.preview, 'closed')
    assert.equal(lost.state.pane, 'chat')
  })

  it('maps system edge swipes to the same pane gestures as middle swipes', () => {
    assert.deepEqual(edgeGestureOf(INITIAL_SHELL, 'left'), { kind: 'open', side: 'left' })
    assert.deepEqual(edgeGestureOf(INITIAL_SHELL, 'right'), { kind: 'open', side: 'right' })

    const hidden = run(INITIAL_SHELL, { type: 'preview-hidden' }).state
    assert.deepEqual(edgeGestureOf(hidden, 'left'), { kind: 'resume' })
    assert.deepEqual(edgeGestureOf(hidden, 'right'), { kind: 'open', side: 'right' })

    const desktop = run(INITIAL_SHELL, { type: 'open-desktop' }).state
    assert.deepEqual(edgeGestureOf(desktop, 'left'), { kind: 'none' })
    assert.deepEqual(edgeGestureOf(desktop, 'right'), { kind: 'close', side: 'left' })

    const tasks = run(INITIAL_SHELL, { type: 'open-tasks' }).state
    assert.deepEqual(edgeGestureOf(tasks, 'left'), { kind: 'close', side: 'right' })
    assert.deepEqual(edgeGestureOf(tasks, 'right'), { kind: 'none' })

    const preview = run(INITIAL_SHELL, { type: 'preview-visible' }).state
    assert.deepEqual(edgeGestureOf(preview, 'left'), { kind: 'none' })
    const progress = run(INITIAL_SHELL, { type: 'open-progress', appId: 'app-1' }).state
    assert.deepEqual(edgeGestureOf(progress, 'left'), { kind: 'none' })
  })
})
