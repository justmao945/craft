import { useCallback, useEffect, useRef } from 'react'
import { appState, byDate, statusText } from './appPresentation'
import { appStore, developmentFeed } from '../platform/native'
import type { Conversation, Conversations } from './conversations'
import type { AppInfo } from '../shared/types'
import type { DevelopmentModel, DevelopmentProject } from '../shared/development'
import { developmentModelFromConfig } from '../shared/development'
import type { Translator } from '../shared/i18n'
import { taskUsageOf } from './taskUsage'

interface SavedModels {
  development?: DevelopmentModel
  subagent?: DevelopmentModel
}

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

function snapshot(apps: AppInfo[], conversations: Conversations, t: Translator, models: SavedModels) {
  return {
    generatedAt: Date.now(),
    projects: developmentProjects(apps, conversations).map((app): DevelopmentProject => {
      const live = conversations.peek(app.id)
      const latestStep = live?.steps.at(-1)
      // An active run keeps the config it actually started with even if settings change; idle
      // projects show the currently saved routes. Neither ever comes from stored endpoints/keys.
      const running = !!live?.busy
      const developmentModel = running ? live?.runModel ?? models.development : models.development
      const subagentModel = running ? live?.runSubagentModel ?? models.subagent : models.subagent
      return {
        id: app.id,
        name: app.name,
        icon: app.icon,
        completed: completed(app, live),
        state: live?.busy ? 'running' : live?.queued ? 'queued' : 'idle',
        queued: live?.queued ?? 0,
        startedAt: live?.startedAt ?? 0,
        latestAction: live ? statusText(live.status || latestStep?.name || '', t) : '',
        ...(developmentModel ? { developmentModel } : {}),
        ...(subagentModel ? { subagentModel } : {}),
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
  const savedModels = useRef<SavedModels>({})
  const publishNow = useRef<(() => void) | undefined>(undefined)
  const readModels = useCallback(async (): Promise<SavedModels> => {
    const [development, subagent] = await Promise.all([
      appStore.getAgentConfig('development').then(developmentModelFromConfig),
      appStore.getAgentConfig('subagent').then(developmentModelFromConfig),
    ])
    return { development, subagent }
  }, [])

  useEffect(() => {
    if (!enabled) return
    let timer: number | undefined
    let active = true
    let modelRead = 0
    const publish = () => {
      timer = undefined
      if (!active) return
      void developmentFeed.publish(snapshot(apps, conversations, t, savedModels.current)).catch(showError)
    }
    publishNow.current = publish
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
    const refreshModels = () => {
      const read = ++modelRead
      void readModels().then((models) => {
        if (!active || read !== modelRead) return
        savedModels.current = models
        schedule()
      }).catch((error) => console.error('Could not read Development model settings', error))
    }
    const onSystemAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string }>).detail
      if (detail?.action === 'settings:config') refreshModels()
    }
    window.addEventListener('craft:system-action', onSystemAction)
    const unsubscribe = conversations.subscribe(schedule)
    schedule()
    refreshModels()
    return () => {
      active = false
      publishNow.current = undefined
      unsubscribe()
      window.removeEventListener('craft:system-action', onSystemAction)
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [apps, conversations, t, enabled, showError, readModels])

  return useCallback(async () => {
    await Promise.all([
      ...developmentProjects(apps, conversations).map((app) => conversations.forApp(app).load()),
      readModels().then((models) => { savedModels.current = models }),
    ])
    publishNow.current?.()
  }, [apps, conversations, readModels])
}
