import { useCallback, useEffect } from 'react'
import { appState, byDate, statusText } from './appPresentation'
import { developmentFeed } from '../platform/native'
import type { Conversation, Conversations } from './conversations'
import type { AppInfo } from '../shared/types'
import type { DevelopmentProject, DevelopmentTaskUsage } from '../shared/development'
import type { CostCurrency } from '../shared/providers'
import type { Translator } from '../shared/i18n'

const OUTPUT_LINES = 3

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

const tail = (text: string) => text.trim().split('\n').slice(-OUTPUT_LINES).join('\n')

type TaskUsageSource = {
  id?: string
  startedAt: number
  finishedAt?: number
  input: number
  output: number
  cache: number
  requests?: number
  webRequests?: number
  cost?: number
  currency?: CostCurrency
}

function taskUsageView(source: TaskUsageSource): DevelopmentTaskUsage {
  const input = Math.max(0, source.input || 0)
  const cache = Math.min(input, Math.max(0, source.cache || 0))
  return {
    ...(source.id ? { id: source.id } : {}),
    startedAt: source.startedAt,
    ...(source.finishedAt !== undefined ? { finishedAt: source.finishedAt } : {}),
    input,
    output: Math.max(0, source.output || 0),
    cache,
    cacheRate: input > 0 ? cache / input * 100 : 0,
    requests: source.requests ?? 0,
    ...(source.webRequests ? { webRequests: source.webRequests } : {}),
    cost: Math.max(0, source.cost ?? 0),
    ...(source.currency ? { currency: source.currency } : {}),
  }
}

function taskUsageOf(live: Conversation | undefined): Pick<DevelopmentProject, 'taskUsage' | 'taskHistory'> {
  if (!live) return {}
  const history = live.taskRecords.slice().reverse().map((record) => taskUsageView(record))
  const current = live.liveTaskUsage
    ? taskUsageView({ ...live.liveTaskUsage, startedAt: live.startedAt || Date.now() })
    : undefined
  const all = current ? [current, ...history] : history
  return { taskUsage: all[0], taskHistory: all.length ? all : undefined }
}

/** Only the newest model text is shared, capped to a small tail window. Tool calls often have no
 *  prose content, so streamed reasoning is the live text; history and tool results stay in the host. */
function latestOutput(conversation: Conversation | undefined): string {
  if (!conversation) return ''
  const live = (conversation.liveText || conversation.liveReasoning).trim()
  if (live) return tail(live)
  for (let index = conversation.messages.length - 1; index >= 0; index--) {
    const message = conversation.messages[index]
    if (message.role === 'assistant' && message.text.trim()) return tail(message.text)
  }
  for (let index = conversation.steps.length - 1; index >= 0; index--) {
    const step = conversation.steps[index]
    if (step.kind === 'note' && step.note?.trim()) return tail(step.note)
    if (step.kind === 'round' && step.reasoning?.trim()) return tail(step.reasoning)
  }
  return ''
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
        output: latestOutput(live),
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
        // Hidden WebViews freeze timers; publish immediately on the throttled stream change.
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
