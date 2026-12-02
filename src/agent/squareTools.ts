import { detectLanguage } from '../i18n'
import { appSettings, giftStore, sourceRepo } from '../native'
import { installSquareWork, refreshSquareWorks } from '../square'
import type { SquareWork } from '../square'
import { buildStatus } from './gifts'
import type { AgentHooks } from './contracts'
import type { ToolArguments } from './tools'
import { optionalString, stringArgument } from './tools'

/** The Square work named by its id or localized display name. */
async function squareWork(args: ToolArguments): Promise<SquareWork> {
  const key = stringArgument(args, 'work')
  const language = detectLanguage()
  const works = await refreshSquareWorks()
  const work = works.find((candidate) => candidate.id === key || candidate.name[language] === key || candidate.name.en === key)
  if (!work) throw new Error(`Unknown Square work: ${key}`)
  return work
}

/** One domain tool for Square discovery, installation and confirmed removal. The catalog and the
 *  bundles come from the remote gifts repository, never from the app package. */
export async function executeSquareTool(args: ToolArguments, hooks: AgentHooks): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'list': {
      const language = detectLanguage()
      const [works, gifts] = await Promise.all([refreshSquareWorks(), giftStore.listGifts()])
      return { works: works.map((work) => {
        const gift = gifts.find((candidate) => candidate.squareId === work.id)
        return {
          id: work.id, name: work.name[language], description: work.description[language],
          author: work.author, version: work.releases[0].version, giftId: gift?.id, installed: !!gift?.releaseSnapshotId,
          project: gift?.hasWorkspace ?? false, status: gift ? buildStatus(gift) : undefined,
        }
      }) }
    }
    case 'install': {
      const work = await squareWork(args)
      const gift = await installSquareWork(work)
      await hooks.onGiftsChanged()
      return { ok: true, gift: { id: gift.id, name: gift.name, status: buildStatus(gift), project: gift.hasWorkspace } }
    }
    case 'remove': {
      const work = await squareWork(args)
      const gift = (await giftStore.listGifts()).find((candidate) => candidate.squareId === work.id)
      if (!gift) throw new Error(`${work.name[detectLanguage()]} is not installed`)
      if (!await hooks.confirm(`Remove ${gift.name}?`, 'all')) return { ok: false, error: 'User did not approve' }
      await hooks.onManageGift?.(gift, 'all')
      return { ok: true, gift: null }
    }
    case 'sync': {
      const status = await sourceRepo.sync()
      const works = await refreshSquareWorks(true)
      return { ok: true, status, works: works.length }
    }
    case 'push': {
      // The fork URL is remembered; the token never is.
      const fork = await appSettings.get<{ url?: string }>('gitFork', {})
      const url = optionalString(args, 'url') ?? fork.url
      if (!url) throw new Error('url is required: your gifts fork, e.g. https://github.com/<you>/gifts.git')
      await sourceRepo.push(url, optionalString(args, 'token'))
      if (url !== fork.url) await appSettings.set('gitFork', { url })
      return { ok: true, origin: url }
    }
    default:
      throw new Error('Unknown square action')
  }
}
