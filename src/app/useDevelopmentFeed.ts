import { useCallback, useEffect } from 'react'
import { appState, byDate, statusText } from './appPresentation'
import { developmentFeed } from '../platform/native'
import type { Conversation, Conversations } from './conversations'
import type { AppInfo } from '../shared/types'
import type { DevelopmentProject } from '../shared/development'
import type { Translator } from '../shared/i18n'
import { taskUsageOf } from './taskUsage'

const active = (live: Conversation | undefined) => !!(live?.busy || live?.queued || live?.waitingForConfirmation)
const openPlan = (live: Conversation | undefined) => !!live?.todos.some((item) => item.status !== 'completed')
const completed = (app: AppInfo, live: Conversation | undefined) =>
  appState(app) === 'published' && !active(live) && !openPlan(live)

/** Active or unfinished projects, plus published projects with a workspace so the task list
 *  keeps a completed section below development. */
function developmentProjects(apps: AppInfo[], conversations: Conversations): AppInfo[] {
  return apps.filter((app) => {
    if (app.system) return false
    const live = conversations.peek(app.id)
    if (appState(app) !== 'published' || active(live) || openPlan(live)) return true
    return app.hasWorkspace
  }).sort((a, b) => {
    const aLive = conversations.peek(a.id)
    const bLive = conversations.peek(b.id)
    const aDone = completed(a, aLive)
    const bDone = completed(b, bLive)
    if (aDone !== bDone) return aDone ? 1 : -1
    return Number(active(bLive)) - Number(active(aLive)) || byDate(a, b)
  })
}

function snapshot(apps: AppInfo[], conversations: Conversations, t: Translator) {
  return {
    generatedAt: Date.now(),
    projects: developmentProjects(apps, conversations).map((app): DevelopmentProject => {
      const live = conversations.peek(app.id)
      const latestStep = live?.steps.at(-1)
      return {
        id: app.id,
        name: app.name,
        icon: app.icon,
        completed: completed(app, live),
        state: live?.busy ? 'running' : live?.queued ? 'queued' : 'idle',
        queued: live?.queued ?? 0,
        startedAt: live?.startedAt ?? 0,
        latestAction: live ? statusText(live.status || latestStep?.name || '', t) : '',
        todos: live?.todos ?? [],
        ...taskUsageOf(live),
      }
    }),
  }
}

/** Process-memory feed consumed by the Development App through @craft/sdk; no history database. */
export function useDevelopmentFeed({ apps, conversations, t, enabled, showError }: {
  apps: AppInfo[]
  conversations: Conversations
  t: Translator
  enabled: boolean
  showError: (error: unknown) => void
}) {
  useEffect(() => {
    if (!enabled) return
    let timer: number | undefined
    let active = true
    const publish = () => {
      timer = undefined
      if (!active) return
      void developmentFeed.publish(snapshot(apps, conversations, t)).catch(showError)
    }
    const schedule = () => {
      if (!active) return
      if (document.visibilityState === 'hidden') {
        // Hidden WebViews freeze timers; publish immediately on explicit state changes.
        if (timer !== undefined) {
          window.clearTimeout(timer)
          timer = undefined
        }
        publish()
        return
      }
      if (timer === undefined) timer = window.setTimeout(publish, 120)
    }
    const unsubscribe = conversations.subscribe(schedule)
    schedule()
    return () => {
      active = false
      unsubscribe()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [apps, conversations, t, enabled, showError])

  return useCallback(async () => {
    await Promise.all(developmentProjects(apps, conversations).map((app) => conversations.forApp(app).load()))
  }, [apps, conversations])
}
