import { Blocks } from 'lucide-react'
import { AGENT_ROUND_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX } from './agent/AgentRuntime'
import { COMPACTION_STATUS } from './agent/context'
import type { Conversation } from './conversations'
import { isMessageKey } from './i18n'
import type { Translator } from './i18n'
import { squareWorks } from './square/catalog'
import type { SquareWork } from './square/catalog'
import type { Gift } from './types'

/** Avatar colours of Gifts that did not come from the Square, in list order. */
const tones = ['mint', 'blue', 'orange', 'lavender'] as const
export const workBySquareId = new Map<string, SquareWork>(squareWorks.map((work) => [work.id, work]))

/** A Gift's Square icon and colour when it came from one, a cycling colour otherwise. */
export function appearanceOf(gift: Gift, gifts: Gift[]) {
  const work = gift.squareId ? workBySquareId.get(gift.squareId) : undefined
  return { Icon: work?.icon ?? Blocks, tone: work?.tone ?? tones[gifts.indexOf(gift) % tones.length] as string }
}

export const day = (locale: string, time: number): string =>
  new Date(time).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })

/** One-line status in lists and headers: unpublished changes, published with its date, or in development. */
export function giftStatus(gift: Gift, t: Translator, locale: string): string {
  return gift.hasDraft ? t('gift.draft')
    : gift.publishedAt ? t('gift.publishedOn', { date: day(locale, gift.publishedAt) })
      : gift.releaseSnapshotId ? t('gift.published') : t('gift.developing')
}

/** A live agent status as text the user reads, including subagent and compaction states. */
export function statusText(status: string, t: Translator): string {
  const subagent = status.startsWith(SUBAGENT_STATUS_PREFIX)
  const base = subagent ? status.slice(SUBAGENT_STATUS_PREFIX.length) : status
  const key = `status.${base}`
  return (subagent ? t('status.subagent') : '') + (
    base.startsWith(AGENT_ROUND_STATUS_PREFIX) ? t('status.working')
      : base === COMPACTION_STATUS ? t('status.compacting')
        : isMessageKey(key) ? t(key) : base)
}

/** What the list shows for a conversation whose agent is still working. */
export function workingLabel(conversation: Conversation, t: Translator): { text: string; waiting: boolean } | undefined {
  if (!conversation.busy) return undefined
  if (conversation.confirmation) return { text: t('status.awaitingConfirm'), waiting: true }
  const current = conversation.todos.find((item) => item.status === 'in_progress') ?? conversation.todos.find((item) => item.status === 'pending')
  if (current) {
    const completed = conversation.todos.filter((item) => item.status === 'completed').length
    return { text: `${completed}/${conversation.todos.length} · ${current.content}`, waiting: false }
  }
  return { text: statusText(conversation.status, t), waiting: false }
}

/** A Gift with a build the run window can open. */
export const runnable = (gift: Gift): boolean => !!(gift.releaseSnapshotId || gift.hasDraft)

/** Newest first by the date that counts: a release by when it was published, a Gift in development by when it was created. */
export const byDate = (a: Gift, b: Gift): number => (b.publishedAt ?? b.createdAt ?? 0) - (a.publishedAt ?? a.createdAt ?? 0)
