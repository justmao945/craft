import { giftManifest, giftStore, preview } from '../native/craft'
import type { Gift } from '../types'
import { buildStatus, resolveGift } from './gifts'
import type { AgentHooks, GiftLayer } from './contracts'
import { stringArgument } from './tools'
import type { ToolArguments } from './tools'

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
    default:
      throw new Error('Unknown gift action')
  }
}
