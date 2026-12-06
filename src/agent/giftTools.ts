import { giftManifest, giftStore, preview, sourceRepo } from '../native'
import type { Gift } from '../types'
import { buildStatus, resolveGift } from './gifts'
import type { AgentHooks, GiftLayer } from './contracts'
import { syncOfficialSources } from './squareTools'
import { stringArgument } from './tools'
import type { ToolArguments } from './tools'

async function assertNoSourceMerge(): Promise<void> {
  if ((await sourceRepo.status()).merging) {
    throw new Error('A source repository merge is active; use square resolve or square abort before changing Gift snapshots')
  }
}

/** Assistant Gift management. Development itself belongs to the asynchronous work mailbox. */
export async function executeGiftTool(args: ToolArguments, hooks: AgentHooks, selectGift?: (gift: Gift) => void | Promise<void>): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'list': {
      const gifts = await giftStore.listGifts()
      return { gifts: gifts.map((gift) => ({ id: gift.id, name: gift.name, squareId: gift.squareId, project: gift.hasWorkspace, status: buildStatus(gift) })) }
    }
    case 'create': {
      const gift = await giftStore.createGift(stringArgument(args, 'name').trim())
      await giftStore.writeFile(gift.id, 'gift.json', giftManifest(gift))
      await selectGift?.(gift)
      await hooks.onGiftsChanged()
      return { ok: true, gift, note: selectGift ? 'This work session is now bound to the Gift.' : 'Empty Gift created. Use work start with its id to develop it.' }
    }
    case 'open': {
      const gift = await resolveGift(stringArgument(args, 'gift'))
      if (gift.releaseSnapshotId) await preview.openRelease(gift.id, gift.name)
      else if (gift.hasDraft) await preview.openDraft(gift.id, gift.name)
      else throw new Error(`"${gift.name}" has no build to open yet`)
      hooks.onWorkOpened?.(gift)
      return { ok: true, gift: { id: gift.id, name: gift.name } }
    }
    case 'remove': {
      const gift = await resolveGift(stringArgument(args, 'gift'))
      const requested = stringArgument(args, 'layer')
      if (requested !== 'release' && requested !== 'project') throw new Error('layer must be release or project')
      const layer: GiftLayer = requested === 'release' ? 'uninstall' : 'project'
      if (layer === 'uninstall' ? !gift.releaseSnapshotId : !gift.hasWorkspace) {
        throw new Error(`"${gift.name}" has no ${layer === 'uninstall' ? 'installed build to remove' : 'development project to remove'}`)
      }
      const approved = await hooks.confirm(layer === 'uninstall' ? `Remove the release of ${gift.name}?` : `Delete the project of ${gift.name}?`, layer)
      if (!approved) return { ok: false, error: 'User did not approve' }
      await hooks.onManageGift?.(gift, layer)
      const left = (await giftStore.listGifts()).find((candidate) => candidate.id === gift.id)
      return { ok: true, gift: left ? { id: left.id, name: left.name, status: buildStatus(left), project: left.hasWorkspace } : null }
    }
    case 'history': {
      const gift = await resolveGift(stringArgument(args, 'gift'))
      return { snapshots: await giftStore.listSnapshots(gift.id) }
    }
    case 'checkpoint': {
      const gift = await resolveGift(stringArgument(args, 'gift'))
      await assertNoSourceMerge()
      const snapshot = await giftStore.createSnapshot(gift.id, stringArgument(args, 'message'))
      return { ok: true, snapshot }
    }
    case 'rollback': {
      const gift = await resolveGift(stringArgument(args, 'gift'))
      const snapshot = stringArgument(args, 'snapshot')
      await assertNoSourceMerge()
      if (!await hooks.confirm(`Roll back ${gift.name} to snapshot ${snapshot}?`, 'rollback')) {
        return { ok: false, error: 'User did not approve' }
      }
      await giftStore.rollback(gift.id, snapshot)
      await hooks.onGiftsChanged()
      return { ok: true, gift: { id: gift.id, name: gift.name }, snapshot }
    }
    case 'update': {
      const gift = await resolveGift(stringArgument(args, 'gift'))
      if (!gift.squareId) throw new Error(`${gift.name} is not a Square Gift`)
      if (!hooks.onWork) throw new Error('Gift updates require the assistant work session hook')
      const result = await syncOfficialSources(args.checkpoint !== false)
      if (!result.ok) return result
      const changed = await sourceRepo.giftChanged(gift.id, gift.releaseSnapshotId)
      if (!changed) return { ...result, changed: false }
      const brief = `The official sources for Square Gift ${gift.name} (${gift.id}) were synchronized, and its current sources differ from the installed release. Inspect the merged sources now in this Gift, build the project, and test its main flow in the real preview. After successful verification, publish a new release with an appropriate message. Do not create another Gift. Report the build, test and publish evidence, or any remaining failure.`
      const work = await hooks.onWork('start', brief, gift)
      return { ...result, changed: true, work }
    }
    default:
      throw new Error('Unknown gift action')
  }
}
