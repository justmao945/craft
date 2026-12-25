import { useCallback, useEffect, useRef } from 'react'
import { appState, byDate, statusText } from './appPresentation'
import { appStore, developmentFeed } from '../platform/native'
import type { Conversation, Conversations } from './conversations'
import type { AppInfo } from '../shared/types'
import type { DevelopmentAgent, DevelopmentModel, DevelopmentProject } from '../shared/development'
import { developmentModelFromConfig } from '../shared/development'
import type { Translator } from '../shared/i18n'
import { SUBAGENT_STATUS_PREFIX } from '../agent/contracts'
import { mainAgentOf } from './developmentAgents'
import { taskUsageOf } from './taskUsage'

interface SavedModels {
  development?: DevelopmentModel
}

function localizeAgent(agent: DevelopmentAgent, t: Translator): DevelopmentAgent {
  if (!agent.action) return agent
  const raw = agent.role === 'subagent' && agent.action.startsWith(SUBAGENT_STATUS_PREFIX)
    ? agent.action.slice(SUBAGENT_STATUS_PREFIX.length)
    : agent.action
  return { ...agent, action: statusText(raw, t) }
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
      // An active run shows its actual runtime telemetry; idle/queued projects use the saved
      // development route. Neither ever comes from stored endpoints/keys.
      const running = !!live?.busy
      const state: DevelopmentProject['state'] = running ? 'running' : live?.queued ? 'queued' : 'idle'
      const latestAction = live ? statusText(live.status || latestStep?.name || '', t) : ''
      const roster = running ? live?.agents.view() : undefined
      const subagents = roster?.subagents.map((agent) => localizeAgent(agent, t))
      const mainAgent = mainAgentOf(
        roster?.main ? localizeAgent(roster.main, t) : undefined,
        state,
        models.development,
        { action: running ? latestAction : undefined, startedAt: live?.startedAt },
      )
      return {
        id: app.id,
        name: app.name,
        icon: app.icon,
        completed: completed(app, live),
        state,
        queued: live?.queued ?? 0,
        startedAt: live?.startedAt ?? 0,
        latestAction,
        mainAgent,
        ...(running && subagents?.length ? { subagents } : {}),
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
    const development = await appStore.getAgentConfig('development').then(developmentModelFromConfig)
    return { development }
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
