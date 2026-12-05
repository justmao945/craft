import { Blocks } from 'lucide-react'
import { AGENT_ROUND_STATUS_PREFIX, NETWORK_RETRY_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX } from './agent/AgentRuntime'
import { COMPACTION_STATUS } from './agent/context'
import type { Conversation } from './conversations'
import { isMessageKey } from './i18n'
import type { Translator } from './i18n'
import { workBySquareId } from './square'
import type { Gift, TodoItem } from './types'

/** Avatar colours of Gifts that did not come from the Square, in list order. */
const tones = ['mint', 'blue', 'orange', 'lavender'] as const

/** A Gift's Square icon and colour when it came from one, a cycling colour otherwise. */
export function appearanceOf(gift: Gift, gifts: Gift[]) {
  const work = gift.squareId ? workBySquareId.get(gift.squareId) : undefined
  return { Icon: work?.icon ?? Blocks, tone: work?.tone ?? tones[gifts.indexOf(gift) % tones.length] as string }
}

/** A calendar day, without its year while that is the current one. */
export const day = (locale: string, time: number): string =>
  new Date(time).toLocaleDateString(locale, new Date(time).getFullYear() === new Date().getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' })

/** A Gift's publication state: nothing built yet, a draft build only, a release, or a release with newer changes. */
export type GiftState = 'developing' | 'draft' | 'published' | 'changed'
export const giftState = (gift: Gift): GiftState =>
  gift.releaseSnapshotId ? (gift.hasDraft ? 'changed' : 'published') : gift.hasDraft ? 'draft' : 'developing'

/** What lists and cards show under a Gift's name: its state word and the date that belongs to it,
  the publication date, the draft's last change, or when the empty project was created. */
export function giftStatus(gift: Gift, t: Translator, locale: string): { state: GiftState; text: string; detail: string } {
  const state = giftState(gift)
  const date = day(locale, state === 'published' ? gift.publishedAt ?? gift.updatedAt : state === 'developing' ? gift.createdAt : gift.updatedAt)
  return {
    state,
    text: t(`gift.${state}`),
    detail: state === 'developing' ? t('gift.createdOn', { date }) : date,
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

/** A Gift with a build the run window can open. */
export const runnable = (gift: Gift): boolean => !!(gift.releaseSnapshotId || gift.hasDraft)

/** Where a tap on a listed Gift leads: a working session opens its development progress, a Gift
 *  still in development (a project, a draft, unpublished changes) opens it too, and a released one
 *  runs its build. No target while it has neither a build nor a project. */
export function giftTargets(gift: Gift, live: Conversation | undefined): 'run' | 'progress' | undefined {
  if (live?.busy || live?.queued) return 'progress'
  if (giftState(gift) === 'published') return runnable(gift) ? 'run' : undefined
  return gift.hasWorkspace || live ? 'progress' : undefined
}

/** Newest first by the date that counts: a release by when it was published, a Gift in development by when it was created. */
export const byDate = (a: Gift, b: Gift): number => (b.publishedAt ?? b.createdAt ?? 0) - (a.publishedAt ?? a.createdAt ?? 0)
