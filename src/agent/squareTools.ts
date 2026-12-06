import { detectLanguage } from '../i18n'
import { giftStore, gitHub, sourceRepo } from '../native'
import type { SourceRepoStatus } from '../native'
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

/** Preserve each registered Gift's dirty paths as its own snapshot, then let native sync handle
 *  unrelated dirty paths, conflicts and divergence. Only a successful merge reloads the catalog. */
export async function syncOfficialSources(checkpoint = true): Promise<OfficialSyncResult> {
  const snapshots: OfficialSyncResult['snapshots'] = []
  if (checkpoint) {
    const before = await sourceRepo.status()
    if (before.merging) return { ok: false, status: { ...before, sync: 'conflicted' }, snapshots }
    const gifts = await giftStore.listGifts()
    for (const gift of gifts) {
      const prefix = `gifts/${gift.id}/`
      if (!before.changes.some((path) => path.startsWith(prefix))) continue
      const snapshot = await giftStore.createSnapshot(gift.id, 'Checkpoint before official Square sync')
      snapshots.push({ giftId: gift.id, snapshot })
    }
  }
  const status = await sourceRepo.sync()
  const ok = status.sync === 'cloned' || status.sync === 'updated' || status.sync === 'up-to-date'
  if (ok) await reloadSquareWorks()
  return { ok, status, snapshots }
}

function mergeFiles(args: ToolArguments): Record<string, string | null> {
  const value = args.files
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('files must be a complete map of conflicted paths')
  for (const content of Object.values(value)) {
    if (typeof content !== 'string' && content !== null) throw new Error('files values must be resolved content or null')
  }
  return value as Record<string, string | null>
}

/** One domain tool for Square discovery, installation, source synchronization and confirmed removal. */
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
      return syncOfficialSources(args.checkpoint !== false)
    case 'conflicts':
      return { conflicts: await sourceRepo.conflicts() }
    case 'resolve': {
      const status = await sourceRepo.resolve(mergeFiles(args), stringArgument(args, 'message'))
      await reloadSquareWorks()
      await hooks.onGiftsChanged()
      return { ok: true, status }
    }
    case 'abort': {
      if (!await hooks.confirm('Abort the source repository merge and restore pre-merge files?', 'merge')) {
        return { ok: false, error: 'User did not approve' }
      }
      const status = await sourceRepo.abort()
      await reloadSquareWorks()
      return { ok: true, status }
    }
    case 'push': {
      const status = await gitHub.push()
      return { ok: true, origin: status.origin, status: status.sync }
    }
    default:
      throw new Error('Unknown square action')
  }
}
