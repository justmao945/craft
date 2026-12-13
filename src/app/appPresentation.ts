import { AlarmClock, BarChart3, BookOpen, CalendarCheck2, Gamepad2, GlassWater, Languages, Settings, Store, Timer, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { AGENT_ROUND_STATUS_PREFIX, NETWORK_RETRY_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX } from '../agent/AgentRuntime'
import { COMPACTION_STATUS } from '../agent/context'
import type { Conversation } from './conversations'
import { isMessageKey } from '../shared/i18n'
import type { Translator } from '../shared/i18n'
import { workByStoreId } from '../catalog/store'
import type { AppInfo, TodoItem } from '../shared/types'

/** Avatar colours of Apps that did not come from the App Store, in list order. */
const tones = ['mint', 'blue', 'orange', 'lavender'] as const

/** The bundled first-party Apps must keep their identity even when the catalog is offline. */
const builtInAppearance: Record<string, { Icon: LucideIcon; tone: string }> = {
  travel: { Icon: BookOpen, tone: 'orange' },
  focus: { Icon: Timer, tone: 'mint' },
  ledger: { Icon: Wallet, tone: 'blue' },
  habit: { Icon: CalendarCheck2, tone: 'orange' },
  words: { Icon: Languages, tone: 'lavender' },
  water: { Icon: GlassWater, tone: 'cyan' },
  schedules: { Icon: AlarmClock, tone: 'cyan' },
  'app-8eb9b3d1': { Icon: Gamepad2, tone: 'lavender' },
  'aa-1e75dd02': { Icon: BarChart3, tone: 'blue' },
  store: { Icon: Store, tone: 'store' },
  settings: { Icon: Settings, tone: 'settings' },
}

/** An App's App Store icon and colour when it came from one, a cycling colour otherwise. */
export function appearanceOf(app: AppInfo, apps: AppInfo[]) {
  const work = app.storeId ? workByStoreId.get(app.storeId) : undefined
  const builtIn = builtInAppearance[app.storeId ?? app.id]
  return {
    Icon: work?.icon ?? builtIn?.Icon ?? (app.name.trim().slice(0, 1).toUpperCase() || '?'),
    tone: work?.tone ?? builtIn?.tone ?? tones[apps.indexOf(app) % tones.length] as string,
  }
}

/** A calendar day, without its year while that is the current one. */
export const day = (locale: string, time: number): string =>
  new Date(time).toLocaleDateString(locale, new Date(time).getFullYear() === new Date().getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' })

/** An App's publication state: nothing built yet, a draft build only, a release, or a release with newer changes. */
export type AppState = 'developing' | 'draft' | 'published' | 'changed'
export const appState = (app: AppInfo): AppState =>
  app.releaseSnapshotId ? (app.hasDraft ? 'changed' : 'published') : app.hasDraft ? 'draft' : 'developing'

/** What lists and cards show under an App's name: its state word and the date that belongs to it,
  the publication date, the draft's last change, or when the empty project was created. */
export function appStatus(app: AppInfo, t: Translator, locale: string): { state: AppState; text: string; detail: string } {
  if (app.system) return { state: 'published', text: t('app.system'), detail: t('app.systemDetail') }
  const state = appState(app)
  const date = day(locale, state === 'published' ? app.publishedAt ?? app.updatedAt : state === 'developing' ? app.createdAt : app.updatedAt)
  return {
    state,
    text: t(`app.${state}`),
    detail: state === 'developing' ? t('app.createdOn', { date }) : date,
  }
}

/** A live agent status as text the user reads, including subagent, compaction and network retry states. */
export function statusText(status: string, t: Translator): string {
  const subagent = status.startsWith(SUBAGENT_STATUS_PREFIX)
  const base = subagent ? status.slice(SUBAGENT_STATUS_PREFIX.length) : status
  const [attempt, total] = base.startsWith(NETWORK_RETRY_STATUS_PREFIX) ? base.slice(NETWORK_RETRY_STATUS_PREFIX.length).split('/') : []
  const key = `status.${base}`
  return (subagent ? t('status.subagent') : '') + (
    base.startsWith(AGENT_ROUND_STATUS_PREFIX) ? t('status.working')
      : attempt !== undefined ? t('status.retrying', { attempt, total })
        : base === COMPACTION_STATUS ? t('status.compacting')
          : isMessageKey(key) ? t(key) : base)
}

/** The plan item being worked on: the one in progress, else the next pending one. */
export const currentTask = (todos: TodoItem[]): TodoItem | undefined =>
  todos.find((item) => item.status === 'in_progress') ?? todos.find((item) => item.status === 'pending')

/** What the list shows for a conversation whose agent is still working. */
export function workingLabel(conversation: Conversation, t: Translator): { text: string; waiting: boolean } | undefined {
  if (!conversation.busy) return undefined
  if (conversation.confirmation) return { text: t('status.awaitingConfirm'), waiting: true }
  const current = currentTask(conversation.todos)
  if (current) {
    const completed = conversation.todos.filter((item) => item.status === 'completed').length
    return { text: `${completed}/${conversation.todos.length} · ${current.content}`, waiting: false }
  }
  return { text: statusText(conversation.status, t), waiting: false }
}

/** An App with a build the run window can open. */
export const runnable = (app: AppInfo): boolean => !!(app.releaseSnapshotId || app.hasDraft)

/** Where a tap on a listed App leads: a working session opens its development progress, an App
 *  still in development (a project, a draft, unpublished changes) opens it too, and a released one
 *  runs its build. No target while it has neither a build nor a project. */
export function appTargets(app: AppInfo, live: Conversation | undefined): 'run' | 'progress' | undefined {
  if (live?.busy || live?.queued) return 'progress'
  if (appState(app) === 'published') return runnable(app) ? 'run' : undefined
  return app.hasWorkspace || live ? 'progress' : undefined
}

/** Newest first by the date that counts: a release by when it was published, an App in development by when it was created. */
export const byDate = (a: AppInfo, b: AppInfo): number => (b.publishedAt ?? b.createdAt ?? 0) - (a.publishedAt ?? a.createdAt ?? 0)
