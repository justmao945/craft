import { detectLanguage } from '../i18n'
import { giftStore } from '../native'
import { gitHub, sourceRepo } from '../repository'
import type { SourceRepoStatus } from '../repository'
import { installSquareWork, refreshSquareWorks, reloadSquareWorks } from '../square'
import type { SquareWork } from '../square'
import type { Snapshot } from '../types'
import { buildStatus } from './gifts'
import type { AgentHooks } from './contracts'
import type { ToolArguments } from './tools'
import { stringArgument } from './tools'

/** The Square work named by its id or localized display name. */
async function squareWork(args: ToolArguments): Promise<SquareWork> {
  const key = stringArgument(args, 'work')
  const language = detectLanguage()
  const works = await refreshSquareWorks()
  const work = works.find((candidate) => candidate.id === key || candidate.name[language] === key || candidate.name.en === key)
  if (!work) throw new Error(`Unknown Square work: ${key}`)
  return work
}

export interface OfficialSyncResult {
  ok: boolean
  status: SourceRepoStatus
  snapshots: { giftId: string; snapshot: Snapshot }[]
}

/** Preserves each registered Gift's dirty paths as its own local snapshot before an update. */
export async function checkpointDirtyGifts(): Promise<OfficialSyncResult['snapshots']> {
  const snapshots: OfficialSyncResult['snapshots'] = []
  const before = await sourceRepo.status()
  const gifts = await giftStore.listGifts()
  for (const gift of gifts) {
    const prefix = `gifts/${gift.id}/`
    if (!before.changes.some((path) => path.startsWith(prefix))) continue
    const snapshot = await giftStore.createSnapshot(gift.id, 'Checkpoint before official Square sync')
    snapshots.push({ giftId: gift.id, snapshot })
  }
  return snapshots
}

/** Fetches official upstream only; no local workspace or local main is touched. A successful
 *  fetch reloads the catalog, whose sources are read from upstream/master. */
export async function syncOfficialSources(): Promise<OfficialSyncResult> {
  const status = await sourceRepo.sync()
  const ok = status.sync === 'cloned' || status.sync === 'updated' || status.sync === 'up-to-date'
  if (ok) await reloadSquareWorks()
  return { ok, status, snapshots: [] }
}

/** One domain tool for Square discovery, installation, official fetch and backup push. */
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
    case 'status':
      return { status: await sourceRepo.status() }
    case 'sync':
      return syncOfficialSources()
    case 'push': {
      const status = await gitHub.push()
      return { ok: true, origin: status.origin, status: status.sync }
    }
    default:
      throw new Error('Unknown square action')
  }
}
