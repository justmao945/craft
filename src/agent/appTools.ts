import { detectLanguage, translate } from '../i18n'
import { appManifest, appStore, preview } from '../native'
import { sourceRepo } from '../repository'
import type { AppInfo } from '../types'
import { buildStatus, resolveApp } from './apps'
import type { AgentHooks, AppLayer } from './contracts'
import { checkpointDirtyApps, syncOfficialSources } from './storeTools'
import { stringArgument } from './tools'
import type { ToolArguments } from './tools'

/** Assistant App management. Development itself belongs to the asynchronous work mailbox. */
export async function executeAppTool(args: ToolArguments, hooks: AgentHooks, selectApp?: (app: AppInfo) => void | Promise<void>): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'list': {
      const apps = await appStore.listApps()
      return { apps: apps.map((app) => ({ id: app.id, name: app.name, storeId: app.storeId, project: app.hasWorkspace, status: buildStatus(app) })) }
    }
    case 'create': {
      const app = await appStore.createApp(stringArgument(args, 'name').trim())
      await appStore.writeFile(app.id, 'app.json', appManifest(app))
      await selectApp?.(app)
      await hooks.onAppsChanged()
      return { ok: true, app, note: selectApp ? 'This work session is now bound to the App.' : 'Empty App created. Use work start with its id to develop it.' }
    }
    case 'open': {
      const app = await resolveApp(stringArgument(args, 'app'))
      if (app.releaseSnapshotId) await preview.openRelease(app.id, app.name)
      else if (app.hasDraft) await preview.openDraft(app.id, app.name)
      else throw new Error(`"${app.name}" has no build to open yet`)
      hooks.onWorkOpened?.(app)
      return { ok: true, app: { id: app.id, name: app.name } }
    }
    case 'remove': {
      const app = await resolveApp(stringArgument(args, 'app'))
      const requested = stringArgument(args, 'layer')
      if (requested !== 'release' && requested !== 'project') throw new Error('layer must be release or project')
      const layer: AppLayer = requested === 'release' ? 'uninstall' : 'project'
      if (layer === 'uninstall' ? !app.releaseSnapshotId : !app.hasWorkspace) {
        throw new Error(`"${app.name}" has no ${layer === 'uninstall' ? 'installed build to remove' : 'development project to remove'}`)
      }
      const approved = await hooks.confirm(layer === 'uninstall' ? `Remove the release of ${app.name}?` : `Delete the project of ${app.name}?`, layer)
      if (!approved) return { ok: false, error: 'User did not approve' }
      await hooks.onManageApp?.(app, layer)
      const left = (await appStore.listApps()).find((candidate) => candidate.id === app.id)
      return { ok: true, app: left ? { id: left.id, name: left.name, status: buildStatus(left), project: left.hasWorkspace } : null }
    }
    case 'history': {
      const app = await resolveApp(stringArgument(args, 'app'))
      return { snapshots: await appStore.listSnapshots(app.id) }
    }
    case 'checkpoint': {
      const app = await resolveApp(stringArgument(args, 'app'))
      const snapshot = await appStore.createSnapshot(app.id, stringArgument(args, 'message'))
      return { ok: true, snapshot }
    }
    case 'rollback': {
      const app = await resolveApp(stringArgument(args, 'app'))
      const snapshot = stringArgument(args, 'snapshot')
      if (!await hooks.confirm(`Roll back ${app.name} to snapshot ${snapshot}?`, 'rollback')) {
        return { ok: false, error: 'User did not approve' }
      }
      await appStore.rollback(app.id, snapshot)
      await hooks.onAppsChanged()
      return { ok: true, app: { id: app.id, name: app.name }, snapshot }
    }
    case 'update': {
      const app = await resolveApp(stringArgument(args, 'app'))
      if (!app.storeId) throw new Error(`${app.name} is not an App Store App`)
      if (!hooks.onWork) throw new Error('App updates require the assistant work session hook')
      const snapshots = args.checkpoint === false ? [] : await checkpointDirtyApps()
      const result = { ...(await syncOfficialSources()), snapshots }
      if (!result.ok) return result
      const changed = await sourceRepo.appChanged(app.id, app.releaseSnapshotId)
      if (!changed) return { ...result, changed: false }
      const snapshot = await appStore.adoptUpstreamSources(app.id, translate(detectLanguage(), 'store.updateMessage'))
      const brief = `The official upstream sources for the App Store App ${app.name} (${app.id}) were fetched and adopted into its workspace as a local snapshot. Build the project, and test its main flow in the real preview. After successful verification, publish a new release with an appropriate message. Do not create another App. Report the build, test and publish evidence, or any remaining failure.`
      const work = await hooks.onWork('start', brief, app)
      return { ...result, changed: true, snapshot, work }
    }
    default:
      throw new Error('Unknown app action')
  }
}
