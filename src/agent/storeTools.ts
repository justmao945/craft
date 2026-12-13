import { detectLanguage } from '../shared/i18n'
import { appStore } from '../platform/native'
import { installStoreWork, refreshStoreWorks } from '../catalog/store'
import type { StoreWork } from '../catalog/store'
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

/** One domain tool for App Store discovery, installation and removal. */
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
    default:
      throw new Error('Unknown store action')
  }
}
