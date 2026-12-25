import { compileProject } from '../compiler/compiler'
import { appStore, preview } from '../platform/native'
import { addCost, webRequestCost } from '../shared/pricing'
import type { AgentConfig, AppInfo } from '../shared/types'
import { executeAppTool } from './appTools'
import { buildStatus, noProject, resolveApp } from './apps'
import { uploadImage } from './imageClient'
import type { ContentPart, ToolCall } from './context'
import { SUBAGENT_STATUS_PREFIX } from './contracts'
import type { AgentHooks } from './contracts'
import { failQueuedDelegate } from './agentTelemetry'
import { executeDeviceTool } from './deviceTools'
import { readTodo, todoItems } from './plan'
import type { NetworkRetryHooks } from './network'
import type { ToolList } from './providers/types'
import { executeScheduleTool } from './scheduleTools'
import { appBuildLockKey, fileLockKey, withKeyLock } from './sharedLocks'
import { endStep, startStep } from './steps'
import type { StepSink } from './steps'
import type { BatchToolCall } from './toolBatch'
import { assertDelegateAllowed, assertToolAllowed, assertWorkAllowed, isSubagentRole } from './toolPolicy'
import type { AgentRole } from './toolPolicy'
import { runFileTool, runMemoryTool, runPreviewTool } from './toolRunners'
import { capText, clampWebCount } from './toolOutput'
import { optionalNumber, stringArgument, ToolArgumentsSchema } from './tools'
import type { ToolArguments } from './tools'
import type { BuildState, FileTarget, TurnAccounting } from './runtimeTypes'
import { readUrl, webSearch } from './webTools'
import { workspaceHash } from './workspaceHash'

/** Runtime operations the tool layer needs from whichever AgentRuntime owns the call. */
export interface ToolRuntime {
  readonly role: AgentRole
  readonly mode: 'app' | 'general'
  readonly hooks: AgentHooks
  networkRetry(statusPrefix: string): NetworkRetryHooks
  appId(): string
  fileTarget(): FileTarget
  projectApp(): Promise<AppInfo>
  planKey(): string
  setStatus(text: string): void
  selectApp(app: AppInfo): Promise<void>
  runSubagent(task: string, app: AppInfo | undefined, turn: TurnAccounting | undefined, owner?: string): Promise<unknown>
  /** Reserves an owner for a delegate call queued behind concurrency limits. */
  queueDelegate?(task: string): string
  /** Records one direct web request on the calling runtime's own telemetry. */
  recordWebRequest?(config: AgentConfig): void
  getLastBuild(): BuildState | undefined
  setLastBuild(build: BuildState | undefined): void
}

export interface ToolCallContext {
  runtime: ToolRuntime
  config: AgentConfig
  roundTools: ToolList
  statusPrefix: string
  subagent: boolean
  record: StepSink
  turn: TurnAccounting | undefined
  pendingScreenshots: ContentPart[]
}

async function publishApp(app: AppInfo, message: string, runtime: ToolRuntime, build: BuildState): Promise<unknown> {
  const unchanged = async (): Promise<void> => {
    const workspace = await appStore.getWorkspace(app.id)
    if (await workspaceHash(workspace.files) !== build.sourcesHash) {
      runtime.setLastBuild(undefined)
      throw new Error(`${app.name}'s sources changed since its last build; run build before publishing it`)
    }
  }
  await unchanged()
  if (!await runtime.hooks.confirm(`Publish ${app.name}?`, 'publish')) return { ok: false, error: 'User did not approve publishing' }
  // The confirmation may have waited while another conversation touched the project.
  await unchanged()
  const snapshot = await appStore.createSnapshot(app.id, message)
  await appStore.saveBuild(app.id, snapshot.id, build.artifact.js, build.artifact.css, false, build.artifact.icon)
  const published = await appStore.publish(app.id, snapshot.id)
  await runtime.hooks.onAppsChanged()
  return {
    ok: true,
    app: { id: published.id, name: published.name, status: buildStatus(published), project: published.hasWorkspace },
    snapshot: { id: snapshot.id, message: capText(snapshot.message, 200), createdAt: snapshot.createdAt },
  }
}

async function buildApp(app: AppInfo, runtime: ToolRuntime): Promise<unknown> {
  runtime.setLastBuild(undefined)
  const workspace = await appStore.getWorkspace(app.id)
  runtime.setStatus(`Compiling ${workspace.app.name}`)
  const sourcesHash = await workspaceHash(workspace.files)
  const result = await compileProject(workspace.files)
  if (result.diagnostics.length || !result.js) return { ok: false, diagnostics: result.diagnostics }
  const buildId = await appStore.saveBuild(app.id, undefined, result.js, result.css, true, result.icon)
  runtime.setLastBuild({
    appId: app.id,
    artifact: { buildId, js: result.js, css: result.css, icon: result.icon },
    sourcesHash,
  })
  // The first draft build turns the App into "unpublished changes" in the lists.
  await runtime.hooks.onAppsChanged()
  await preview.openDraft(app.id, workspace.app.name, true)
  return { ok: true, buildId, diagnostics: [] }
}

export async function executeAgentTool(
  name: string,
  args: ToolArguments,
  config: AgentConfig,
  allowedTools: ToolList,
  runtime: ToolRuntime,
  turn: TurnAccounting | undefined,
  delegateOwner?: string,
): Promise<unknown> {
  assertToolAllowed(runtime.role, allowedTools, name)
  switch (name) {
    case 'app':
      return executeAppTool(args, runtime.hooks, runtime.mode === 'app' ? (app) => runtime.selectApp(app) : undefined)
    case 'work': {
      assertWorkAllowed(runtime.role)
      if (!runtime.hooks.onWork) throw new Error('Work sessions are only available to the assistant')
      const action = stringArgument(args, 'action')
      if (action !== 'start' && action !== 'send' && action !== 'status' && action !== 'stop') throw new Error('Unknown work action')
      if ((action === 'start' || action === 'send') && !args.brief) throw new Error('brief is required')
      const named = args.app === undefined ? undefined : await resolveApp(stringArgument(args, 'app'))
      return runtime.hooks.onWork(action, args.brief === undefined ? undefined : stringArgument(args, 'brief'), named)
    }
    case 'web': {
      const retry = runtime.networkRetry(isSubagentRole(runtime.role) ? SUBAGENT_STATUS_PREFIX : '')
      switch (stringArgument(args, 'action')) {
        case 'search':
          return webSearch(config, stringArgument(args, 'query'), clampWebCount(optionalNumber(args, 'count')), args.need_content === true, retry)
        case 'read':
          return readUrl(config, stringArgument(args, 'url'), retry)
        default:
          throw new Error('Unknown web action')
      }
    }
    case 'file': {
      const target = runtime.fileTarget()
      const run = () => runFileTool(args, target, () => {
        const build = runtime.getLastBuild()
        if (target.appId && build?.appId === target.appId) runtime.setLastBuild(undefined)
      })
      const action = typeof args.action === 'string' ? args.action : ''
      if ((action === 'write' || action === 'edit') && typeof args.path === 'string') {
        return withKeyLock(fileLockKey(target.appId ?? 'general', args.path), run)
      }
      return run()
    }
    case 'build': {
      const app = await runtime.projectApp()
      if (!app.hasWorkspace) throw new Error(noProject(app))
      return withKeyLock(appBuildLockKey(app.id), () => buildApp(app, runtime))
    }
    case 'preview': {
      const appId = runtime.appId()
      return withKeyLock(appBuildLockKey(appId), () => runPreviewTool(args, appId))
    }
    case 'todo': {
      const action = stringArgument(args, 'action')
      if (action !== 'read' && action !== 'write') throw new Error('Unknown todo action')
      const named = runtime.role === 'general' && args.app !== undefined ? await resolveApp(stringArgument(args, 'app')) : undefined
      if (action === 'write' && runtime.role === 'general' && args.app !== undefined) {
        throw new Error('The assistant only reads App plans; use work send to change one')
      }
      const key = named?.id ?? runtime.planKey()
      if (action === 'read') return { items: await readTodo(key) }
      const items = todoItems(args.items)
      await runtime.hooks.onTodo(items)
      return { ok: true, items }
    }
    case 'memory':
      if (runtime.role !== 'general') throw new Error('Long-term memory belongs only to the assistant')
      return runMemoryTool(args)
    case 'schedule':
      if (runtime.role !== 'general') throw new Error('Tasks belong only to the assistant')
      return executeScheduleTool(args)
    case 'device':
      if (runtime.role !== 'general') throw new Error('The phone belongs only to the assistant')
      return executeDeviceTool(args)
    case 'delegate': {
      assertDelegateAllowed(runtime.role)
      const app = runtime.role === 'app' ? await runtime.projectApp() : undefined
      return runtime.runSubagent(stringArgument(args, 'task'), app, turn, delegateOwner)
    }
    case 'publish': {
      if (runtime.role !== 'app') throw new Error('Only the main App session can publish')
      const app = await runtime.projectApp()
      const build = runtime.getLastBuild()
      if (!build || build.appId !== app.id) throw new Error(`Build ${app.name} before publishing it`)
      return publishApp(app, stringArgument(args, 'message'), runtime, build)
    }
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}

/** Reads a delegate call's raw task before the batch scheduler starts it, so queued children appear. */
function queuedDelegateOwner(runtime: ToolRuntime, roundTools: ToolList, call: ToolCall): string | undefined {
  if (call.function.name !== 'delegate' || runtime.role !== 'app' || runtime.mode !== 'app') return undefined
  if (!roundTools.some((tool) => tool.function.name === 'delegate')) return undefined
  try {
    const args = ToolArgumentsSchema.parse(JSON.parse(call.function.arguments || '{}'))
    return runtime.queueDelegate?.(stringArgument(args, 'task'))
  } catch {
    return undefined
  }
}

export function prepareToolCall(call: ToolCall, context: ToolCallContext): BatchToolCall {
  const { runtime, config, roundTools, statusPrefix, subagent, record, turn, pendingScreenshots } = context
  const name = call.function.name
  const delegateOwner = queuedDelegateOwner(runtime, roundTools, call)
  const tool = startStep(record, { kind: 'tool', name, subagent })
  let args: ToolArguments | undefined
  const finish = (output: unknown): unknown => {
    endStep(record, tool, args, output)
    return output
  }
  return {
    id: call.id,
    name,
    denied: (message) => {
      failQueuedDelegate(runtime.hooks, delegateOwner, message)
      return finish({ ok: false, error: message })
    },
    run: async () => {
      runtime.setStatus(`${statusPrefix}${name}`)
      let output: unknown
      try {
        const toolArgs = ToolArgumentsSchema.parse(JSON.parse(call.function.arguments || '{}'))
        args = toolArgs
        output = await executeAgentTool(name, toolArgs, config, roundTools, runtime, turn, delegateOwner)
        if (name === 'web' && (toolArgs.action === 'search' || toolArgs.action === 'read')) {
          if (turn) {
            const fee = webRequestCost(config.provider, config.model)
            turn.usage.webRequests = (turn.usage.webRequests ?? 0) + 1
            // An unpublished per-request fee leaves known token costs intact and marks the turn partial.
            addCost(turn.usage, fee)
            runtime.hooks.onUsage?.({ ...turn.usage })
            runtime.recordWebRequest?.(config)
          }
        }
        if (name === 'preview') {
          let image = typeof output === 'string' && toolArgs.action === 'screenshot' ? output : undefined
          if (!image && output && typeof output === 'object' && !Array.isArray(output)
            && 'screenshot' in output && typeof output.screenshot === 'string') {
            image = output.screenshot
          }
          if (image) {
            const extras = output && typeof output === 'object' && !Array.isArray(output)
              ? Object.fromEntries(Object.entries(output).filter(([key]) => key !== 'screenshot'))
              : {}
            pendingScreenshots.push(await uploadImage(config, image))
            output = { ...extras, ok: true, note: 'Screenshot follows' }
          }
        }
      } catch (error) {
        output = { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
      return finish(output)
    },
  }
}
