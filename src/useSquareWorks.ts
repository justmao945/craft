import { useRef, useState } from 'react'
import type { GiftLayer } from './agent/hooks'
import { compileProject } from './compiler/compiler'
import type { Conversations, Conversation } from './conversations'
import type { Translator } from './i18n'
import { giftStore } from './native/craft'
import type { SquareId, SquareWork } from './square/catalog'
import type { Gift } from './types'

/** Publishes a Gift that kept only its project: the workspace as it stands is built and released. */
async function republish(gift: Gift, message: string): Promise<Gift> {
  const workspace = await giftStore.getWorkspace(gift.id)
  const result = await compileProject(workspace.files)
  if (result.diagnostics.length || !result.js) throw new Error(result.diagnostics.join('\n'))
  const snapshot = await giftStore.createSnapshot(gift.id, message)
  await giftStore.saveBuild(gift.id, snapshot.id, result.js, result.css, false)
  return giftStore.publish(gift.id, snapshot.id)
}

/** Square works as Gifts: install (or republish a kept project), run, develop, and the two-tap
 *  Uninstall that removes the whole Gift. One job runs at a time, and the Square shows it as busy. */
export function useSquareWorks({ gifts, apiKey, conversations, onDevelopFromPreview, runGift, removeGift, showConversation, refreshGifts, notice, showError, t }: {
  gifts: Gift[]
  apiKey: string
  conversations: Conversations
  /** Marks a work's conversation as opened from its preview, so back returns to that preview. */
  onDevelopFromPreview: (giftId: string) => void
  runGift: (gift: Gift) => Promise<void>
  removeGift: (gift: Gift, scope: GiftLayer | 'all') => Promise<void>
  showConversation: (conversation: Conversation) => Promise<void>
  refreshGifts: () => Promise<void>
  notice: (text: string) => void
  showError: (error: unknown) => void
  t: Translator
}) {
  const [squareBusy, setSquareBusy] = useState(false)
  /** The Square work whose Uninstall is armed for its confirming second tap; resets after 3s. */
  const [squareConfirm, setSquareConfirm] = useState<SquareId>()
  const installLock = useRef(false)

  /** A Square work is installed while the Gift it was installed as still has its release. */
  const squareInstalled = (id: SquareId): boolean => gifts.some((gift) => gift.squareId === id && !!gift.releaseSnapshotId)

  /** Installs a Square work as a Gift (sources, release build, first snapshot) unless it already is one.
   *  A Gift uninstalled from its run window but kept as a project is published again from that project. */
  const installSquareWork = async (work: SquareWork): Promise<Gift> => {
    const existing = gifts.find((candidate) => candidate.squareId === work.id)
    let gift: Gift
    if (existing?.releaseSnapshotId) return existing
    if (existing) {
      gift = await republish(existing, t('square.republishMessage'))
    } else {
      const bundle = await work.load()
      gift = await giftStore.installSquareWork({ squareId: work.id, name: t(`square.${work.id}.name`), files: bundle.files, js: bundle.js, css: bundle.css, message: t('square.snapshotMessage') })
    }
    await refreshGifts()
    notice(t('notice.installed', { name: gift.name }))
    return gift
  }

  /** Runs one Square job at a time: an install reads the bundle and writes a Gift's files. */
  const squareJob = async (job: () => Promise<unknown>) => {
    if (squareBusy || installLock.current) return
    installLock.current = true
    setSquareBusy(true)
    try {
      await job()
    } catch (error) {
      showError(error)
    } finally {
      installLock.current = false
      setSquareBusy(false)
    }
  }

  /** A tap on a Square card, or on one of its works in quick access: installed when needed, then run. */
  const openSquareWork = (work: SquareWork) => squareJob(async () => {
    await runGift(await installSquareWork(work))
  })

  /** The Square's Uninstall, armed by a first tap: the whole Gift goes, release and project alike. */
  const uninstallSquareWork = async (work: SquareWork) => {
    const gift = gifts.find((candidate) => candidate.squareId === work.id)
    if (!gift || squareBusy) return
    if (squareConfirm !== work.id) {
      setSquareConfirm(work.id)
      return
    }
    setSquareConfirm(undefined)
    await squareJob(() => removeGift(gift, 'all'))
  }

  /** Opens the work's sources in a conversation: installs it as a Gift the first time, and
   *  recreates a deleted development workspace from the bundled sources. */
  const developWork = async (work: SquareWork, fromPreview = false) => {
    if (squareBusy || installLock.current) return
    installLock.current = true
    setSquareBusy(true)
    try {
      let gift = gifts.find((candidate) => candidate.squareId === work.id)
      // Developing needs the model; running the installed work does not.
      if (!gift?.hasWorkspace && !apiKey.trim()) throw new Error(t('notice.needModel'))
      if (gift && !gift.hasWorkspace) {
        gift = await giftStore.restoreSquareWorkspace(gift.id, (await work.load()).files, t('square.snapshotMessage'))
        await refreshGifts()
      } else if (!gift) {
        gift = await installSquareWork(work)
      }
      await showConversation(conversations.forGift(gift))
      if (fromPreview) onDevelopFromPreview(gift.id)
    } catch (error) {
      showError(error)
    } finally {
      installLock.current = false
      setSquareBusy(false)
    }
  }

  return { squareBusy, squareConfirm, setSquareConfirm, squareInstalled, installSquareWork, openSquareWork, uninstallSquareWork, developWork, squareJob }
}
