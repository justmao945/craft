import { useCallback, useEffect, useRef } from 'react'
import { statusText } from './appPresentation'
import { appStore, developmentFeed } from '../platform/native'
import type { Conversations } from './conversations'
import type { AppInfo } from '../shared/types'
import type { DevelopmentAgent, DevelopmentModel, DevelopmentProject } from '../shared/development'
import { developmentModelFromConfig } from '../shared/development'
import type { Translator } from '../shared/i18n'
import { SUBAGENT_STATUS_PREFIX } from '../agent/contracts'
import { mainAgentOf } from './developmentAgents'
import {
  developmentFeedInputs, developmentProjectCompleted, developmentProjects, sameDevelopmentFeedInputs,
  type DevelopmentFeedInput,
} from './developmentFeed'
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

function snapshot(projects: AppInfo[], conversations: Conversations, t: Translator, models: SavedModels) {
  return {
    generatedAt: Date.now(),
    projects: projects.map((app): DevelopmentProject => {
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
        completed: developmentProjectCompleted(app, live),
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
    let pendingForce = false
    let lastInputs: DevelopmentFeedInput[] | undefined
    let lastProjects: string | undefined
    const publish = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer)
        timer = undefined
      }
      if (!active) return
      const force = pendingForce
      pendingForce = false
      const projects = developmentProjects(apps, conversations)
      const inputs = developmentFeedInputs(projects, conversations)
      if (!force && sameDevelopmentFeedInputs(lastInputs, inputs)) return
      const next = snapshot(projects, conversations, t, savedModels.current)
      const encoded = JSON.stringify(next.projects)
      lastInputs = inputs
      if (encoded === lastProjects) return
      lastProjects = encoded
      void developmentFeed.publish(next).catch((error) => {
        lastInputs = undefined
        lastProjects = undefined
        showError(error)
      })
    }
    publishNow.current = () => {
      pendingForce = true
      publish()
    }
    const schedule = (force = false) => {
      if (!active) return
      if (force) pendingForce = true
      if (document.visibilityState === 'hidden') {
        // Hidden WebViews freeze timers; publish immediately on explicit state changes.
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
        schedule(true)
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
