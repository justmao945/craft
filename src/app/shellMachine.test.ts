import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { INITIAL_SHELL, drawerSideOf, edgeGestureOf, transitionShell } from './shellMachine.ts'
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

describe('three persistent shell columns', () => {
  it('moves between desktop, chat and development through the middle column', () => {
    const desktop = run(INITIAL_SHELL, { type: 'open-desktop' })
    assert.equal(desktop.state.pane, 'desktop')
    assert.equal(drawerSideOf(desktop.state), 'left')
    assert.deepEqual(desktop.commands, [])

    const tasksFromDesktop = run(desktop.state, { type: 'open-tasks' })
    assert.equal(tasksFromDesktop.state, desktop.state)

    const chat = run(desktop.state, { type: 'close-drawer' })
    assert.equal(chat.state.pane, 'chat')
    assert.equal(drawerSideOf(chat.state), undefined)

    const tasks = run(chat.state, { type: 'open-tasks' })
    assert.equal(tasks.state.pane, 'tasks')
    assert.equal(drawerSideOf(tasks.state), 'right')
  })

  it('keeps an App inside desktop while moving to chat and back', () => {
    const app = run(INITIAL_SHELL, { type: 'preview-visible' })
    assert.equal(app.state.pane, 'desktop')
    assert.equal(app.state.preview, 'visible')

    const chat = run(app.state, { type: 'preview-hidden' })
    assert.equal(chat.state.pane, 'chat')
    assert.equal(chat.state.preview, 'hidden')

    const desktop = run(chat.state, { type: 'open-desktop' })
    assert.equal(desktop.state.pane, 'desktop')
    assert.equal(desktop.state.preview, 'visible')
    assert.deepEqual(desktop.commands, [{ type: 'resume-preview' }])

    const hiddenAgain = run(desktop.state, { type: 'close-drawer' })
    assert.equal(hiddenAgain.state.pane, 'chat')
    assert.equal(hiddenAgain.state.preview, 'hidden')
    assert.deepEqual(hiddenAgain.commands, [{ type: 'hide-preview' }])
  })

  it('keeps the desktop App and development session when visiting other columns', () => {
    const app = run(INITIAL_SHELL, { type: 'preview-visible' })
    const session = run(app.state, { type: 'open-progress', appId: 'app-1' })
    assert.equal(session.state.pane, 'tasks')
    assert.equal(session.state.preview, 'hidden')
    assert.equal(session.state.progressAppId, 'app-1')
    assert.equal(drawerSideOf(session.state), 'right')
    assert.deepEqual(session.commands, [{ type: 'hide-preview' }])

    const chat = run(session.state, { type: 'close-drawer' })
    assert.equal(chat.state.progressAppId, 'app-1')
    assert.equal(chat.state.preview, 'hidden')

    const tasksAgain = run(chat.state, { type: 'open-tasks' })
    assert.equal(tasksAgain.state.progressAppId, 'app-1')
    const desktop = run(chat.state, { type: 'open-desktop' })
    assert.equal(desktop.state.preview, 'visible')
    assert.equal(desktop.state.progressAppId, 'app-1')

    const backToTasks = run(desktop.state, { type: 'preview-hidden' }, { type: 'open-tasks' })
    assert.equal(backToTasks.state.progressAppId, 'app-1')
    const list = run(backToTasks.state, { type: 'close-progress' })
    assert.equal(list.state.pane, 'tasks')
    assert.equal(list.state.progressAppId, undefined)
  })

  it('opens a work session in development from chat and returns to its list in place', () => {
    const session = run(INITIAL_SHELL, { type: 'open-progress', appId: 'app-1' })
    assert.equal(session.state.pane, 'tasks')
    assert.equal(session.state.progressAppId, 'app-1')
    assert.equal(drawerSideOf(session.state), 'right')

    const list = run(session.state, { type: 'close-progress' })
    assert.equal(list.state.pane, 'tasks')
    assert.equal(list.state.progressAppId, undefined)
    assert.equal(drawerSideOf(list.state), 'right')
  })

  it('tracks a native App drag without introducing a second navigation destination', () => {
    const app = run(INITIAL_SHELL, { type: 'preview-visible' })
    const dragging = run(app.state, { type: 'preview-drag-start' })
    assert.equal(dragging.state.pane, 'chat')
    assert.equal(dragging.state.previewDragging, true)

    const cancelled = run(dragging.state, { type: 'preview-drag-cancel' })
    assert.equal(cancelled.state.pane, 'desktop')
    assert.equal(cancelled.state.preview, 'visible')
    assert.equal(cancelled.state.previewDragging, true)
    const settled = run(cancelled.state, { type: 'preview-drag-end' })
    assert.equal(settled.state.previewDragging, false)

    const committed = run(dragging.state, { type: 'preview-hidden' })
    assert.equal(committed.state.pane, 'chat')
    assert.equal(committed.state.preview, 'hidden')
    assert.equal(committed.state.previewDragging, false)
  })

  it('closes only the App child and preserves the other column child', () => {
    const state = run(INITIAL_SHELL,
      { type: 'open-progress', appId: 'app-1' },
      { type: 'preview-visible' },
      { type: 'preview-closed', reveal: 'desktop' })
    assert.equal(state.state.pane, 'desktop')
    assert.equal(state.state.preview, 'closed')
    assert.equal(state.state.progressAppId, 'app-1')

    const failedResume = run(INITIAL_SHELL, { type: 'preview-visible' }, { type: 'preview-hidden' },
      { type: 'open-desktop' }, { type: 'preview-lost' })
    assert.equal(failedResume.state.pane, 'desktop')
    assert.equal(failedResume.state.preview, 'closed')
  })

  it('maps edge gestures to columns even while development shows its child', () => {
    assert.deepEqual(edgeGestureOf(INITIAL_SHELL, 'left'), { kind: 'open', side: 'left' })
    assert.deepEqual(edgeGestureOf(INITIAL_SHELL, 'right'), { kind: 'open', side: 'right' })

    const session = run(INITIAL_SHELL, { type: 'open-progress', appId: 'app-1' }).state
    assert.deepEqual(edgeGestureOf(session, 'left'), { kind: 'close', side: 'right' })
    assert.deepEqual(edgeGestureOf(session, 'right'), { kind: 'none' })

    const app = run(INITIAL_SHELL, { type: 'preview-visible' }).state
    assert.deepEqual(edgeGestureOf(app, 'right'), { kind: 'none' })
  })
})
