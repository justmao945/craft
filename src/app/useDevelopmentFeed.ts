import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { appState, byDate, statusText } from './appPresentation'
import { developmentFeed } from '../platform/native'
import type { Conversation, Conversations } from './conversations'
import type { AppInfo, TodoItem } from '../shared/types'
import type { Translator } from '../shared/i18n'

const OUTPUT_LINES = 8

export interface DevelopmentProjectSnapshot {
  id: string
  name: string
  state: 'running' | 'queued' | 'idle'
  queued: number
  latestAction: string
  output: string
  todos: TodoItem[]
}

/** Unfinished projects, plus published projects whose work session is still active. */
export function developmentProjects(apps: AppInfo[], conversations: Conversations): AppInfo[] {
  return apps.filter((app) => {
    const live = conversations.peek(app.id)
    return !app.system && (appState(app) !== 'published' || live?.busy || live?.queued)
  }).sort((a, b) => {
    const aLive = conversations.peek(a.id)
    const bLive = conversations.peek(b.id)
    return Number(!!(bLive?.busy || bLive?.queued)) - Number(!!(aLive?.busy || aLive?.queued)) || byDate(a, b)
  })
}

/** Only the newest model prose is shared; history, tool results and reasoning stay in the host. */
function latestOutput(conversation: Conversation | undefined): string {
  if (!conversation) return ''
  let lastText = ''
  for (let index = conversation.messages.length - 1; index >= 0; index--) {
    const message = conversation.messages[index]
    if (message.role === 'assistant') {
      lastText = message.text
      break
    }
  }
  const text = (conversation.liveText || lastText).trim()
  return text.split('\n').slice(-OUTPUT_LINES).join('\n')
}

function snapshot(apps: AppInfo[], conversations: Conversations, t: Translator) {
  return {
    generatedAt: Date.now(),
    projects: developmentProjects(apps, conversations).map((app): DevelopmentProjectSnapshot => {
      const live = conversations.peek(app.id)
      const latestStep = live?.steps.at(-1)
      return {
        id: app.id,
        name: app.name,
        state: live?.busy ? 'running' : live?.queued ? 'queued' : 'idle',
        queued: live?.queued ?? 0,
        latestAction: live ? statusText(live.status || latestStep?.name || '', t) : '',
        output: latestOutput(live),
        todos: live?.todos ?? [],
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
  const revision = useSyncExternalStore(conversations.subscribe, () => conversations.revision)
  useEffect(() => {
    if (!enabled) return
    const timer = window.setTimeout(() => {
      void developmentFeed.publish(snapshot(apps, conversations, t)).catch(showError)
    }, 120)
    return () => window.clearTimeout(timer)
  }, [revision, apps, conversations, t, enabled, showError])

  return useCallback(async () => {
    await Promise.all(developmentProjects(apps, conversations).map((app) => conversations.forApp(app).load()))
  }, [apps, conversations])
}
