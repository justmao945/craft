import { detectLanguage } from '../i18n'
import { appStore } from '../native'
import { sourceRepo } from '../repository'
import type { SourceRepoStatus } from '../repository'
import { installStoreWork, refreshStoreWorks, reloadStoreWorks } from '../store'
import type { StoreWork } from '../store'
import type { Snapshot } from '../types'
import { buildStatus } from './apps'
import type { AgentHooks } from './contracts'
import type { ToolArguments } from './tools'
import { stringArgument } from './tools'

/** The App Store work named by its id or localized display name. */
async function storeWork(args: ToolArguments): Promise<StoreWork> {
  const key = stringArgument(args, 'work')
  const language = detectLanguage()
  const works = await refreshStoreWorks()
  const work = works.find((candidate) => candidate.id === key || candidate.name[language] === key || candidate.name.en === key)
  if (!work) throw new Error(`Unknown App Store work: ${key}`)
  return work
}

export interface OfficialSyncResult {
  ok: boolean
  status: SourceRepoStatus
  snapshots: { appId: string; snapshot: Snapshot }[]
}

/** Preserves each registered App's dirty paths as its own local snapshot before an update. */
export async function checkpointDirtyApps(): Promise<OfficialSyncResult['snapshots']> {
  const snapshots: OfficialSyncResult['snapshots'] = []
  const before = await sourceRepo.status()
  const apps = await appStore.listApps()
  for (const app of apps) {
    const prefix = `apps/${app.id}/`
    if (!before.changes.some((path) => path.startsWith(prefix))) continue
    const snapshot = await appStore.createSnapshot(app.id, 'Checkpoint before official App Store sync')
    snapshots.push({ appId: app.id, snapshot })
  }
  return snapshots
}

/** Fetches official upstream only; no local workspace or local main is touched. A successful
 *  fetch reloads the catalog, whose sources are read from upstream/master. */
export async function syncOfficialSources(): Promise<OfficialSyncResult> {
  const status = await sourceRepo.sync()
  const ok = status.sync === 'cloned' || status.sync === 'updated' || status.sync === 'up-to-date'
  if (ok) await reloadStoreWorks()
  return { ok, status, snapshots: [] }
}

/** One domain tool for App Store discovery, installation and the official fetch. */
export async function executeStoreTool(args: ToolArguments, hooks: AgentHooks): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'list': {
      const language = detectLanguage()
      const [works, apps] = await Promise.all([refreshStoreWorks(), appStore.listApps()])
      return { works: works.map((work) => {
        const app = apps.find((candidate) => candidate.storeId === work.id)
        return {
          id: work.id, name: work.name[language], description: work.description[language],
          author: work.author, version: work.releases[0].version, appId: app?.id, installed: !!app?.releaseSnapshotId,
          project: app?.hasWorkspace ?? false, status: app ? buildStatus(app) : undefined,
        }
      }) }
    }
    case 'install': {
      const work = await storeWork(args)
      const app = await installStoreWork(work)
      await hooks.onAppsChanged()
      return { ok: true, app: { id: app.id, name: app.name, status: buildStatus(app), project: app.hasWorkspace } }
    }
    case 'remove': {
      const work = await storeWork(args)
      const app = (await appStore.listApps()).find((candidate) => candidate.storeId === work.id)
      if (!app) throw new Error(`${work.name[detectLanguage()]} is not installed`)
      if (!await hooks.confirm(`Remove ${app.name}?`, 'all')) return { ok: false, error: 'User did not approve' }
      await hooks.onManageApp?.(app, 'all')
      return { ok: true, app: null }
    }
    case 'status':
      return { status: await sourceRepo.status() }
    case 'sync':
      return syncOfficialSources()
    default:
      throw new Error('Unknown store action')
  }
}
