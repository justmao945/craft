import { detectLanguage, translate } from '../i18n'
import { giftStore } from '../native/craft'
import { squareWorks } from '../square/catalog'
import type { SquareWork } from '../square/catalog'
import { installSquareWork } from '../square/install'
import { buildStatus } from './gifts'
import type { AgentHooks } from './hooks'
import type { ToolArguments } from './tools'
import { stringArgument } from './tools'

const SQUARE_TOOL_NAMES: Record<string, true> = { list_square_works: true, install_square_work: true, uninstall_square_work: true }

export const isSquareTool = (name: string): boolean => Object.hasOwn(SQUARE_TOOL_NAMES, name)

/** The Square work named by its id or localized display name. */
async function squareWork(args: ToolArguments): Promise<SquareWork> {
  const key = stringArgument(args, 'work')
  const language = detectLanguage()
  const work = squareWorks.find((candidate) => candidate.id === key || translate(language, `square.${candidate.id}.name`) === key)
  if (!work) throw new Error(`Unknown Square work: ${key}`)
  return work
}

/** The assistant's Square tools: discover, install, and remove a whole Square Gift after confirmation. */
export async function executeSquareTool(name: string, args: ToolArguments, hooks: AgentHooks): Promise<unknown> {
  switch (name) {
    case 'list_square_works': {
      const language = detectLanguage()
      const gifts = await giftStore.listGifts()
      return { works: squareWorks.map((work) => {
        const gift = gifts.find((candidate) => candidate.squareId === work.id)
        return {
          id: work.id, name: translate(language, `square.${work.id}.name`), description: translate(language, `square.${work.id}.description`),
          author: work.author, version: work.releases[0].version, giftId: gift?.id, installed: !!gift?.releaseSnapshotId,
          project: gift?.hasWorkspace ?? false, status: gift ? buildStatus(gift) : undefined,
        }
      }) }
    }
    case 'install_square_work': {
      const work = await squareWork(args)
      const gift = await installSquareWork(work, (key, vars) => translate(detectLanguage(), key, vars))
      await hooks.onGiftsChanged()
      return { ok: true, gift: { id: gift.id, name: gift.name, status: buildStatus(gift), project: gift.hasWorkspace } }
    }
    case 'uninstall_square_work': {
      const work = await squareWork(args)
      const gift = (await giftStore.listGifts()).find((candidate) => candidate.squareId === work.id)
      if (!gift) throw new Error(`${translate(detectLanguage(), `square.${work.id}.name`)} is not installed`)
      if (!await hooks.confirm(`Remove ${gift.name}?`, 'all')) return { ok: false, error: 'User did not approve' }
      await hooks.onManageGift?.(gift, 'all')
      return { ok: true, gift: null }
    }
    default:
      throw new Error(`Unknown Square tool: ${name}`)
  }
}
