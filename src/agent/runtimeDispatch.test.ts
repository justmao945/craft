import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type { AgentConfig, AppInfo } from '../shared/types.ts'
import { OutputRateAccumulator } from '../shared/outputRate.ts'
import { appSystemPrompt, generalSubagentPrompt, generalSystemPrompt, subagentPrompt } from './prompts.ts'
import { generalSubagentTools, generalTools, projectTools, subagentTools } from './tools.ts'
import type { ToolList } from './providers/types.ts'
import type { AgentHooks, WorkAction, WorkSessionResult } from './contracts.ts'
import type { ToolRuntime } from './agentToolkit.ts'
import type { AgentRole } from './toolPolicy.ts'
import type { TurnAccounting } from './runtimeTypes.ts'

interface BundledAgentModules {
  AgentRuntime: new (hooks: AgentHooks, app?: AppInfo, mode?: 'app' | 'general', sessionId?: string, role?: AgentRole) => {
    serializeContext(): string
  }
  executeAgentTool: (
    name: string,
    args: Record<string, unknown>,
    config: AgentConfig,
    allowedTools: ToolList,
    runtime: ToolRuntime,
    turn: TurnAccounting | undefined,
  ) => Promise<unknown>
}

let bundled: Promise<BundledAgentModules> | undefined

/**
 * Node's strip-only test runner cannot load the runtime's extensionless imports and parameter
 * properties, so bundle the real source with esbuild. These paths only use the injected fake
 * runtime and hooks; platform modules stay inert and no native call or network runs.
 */
function loadAgentModules(): Promise<BundledAgentModules> {
  bundled ??= (async () => {
    const root = fileURLToPath(new URL('../..', import.meta.url))
    const result = await build({
      stdin: {
        contents: [
          "export { AgentRuntime } from './src/agent/AgentRuntime.ts'",
          "export { executeAgentTool } from './src/agent/agentToolkit.ts'",
        ].join('\n'),
        resolveDir: root,
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node24',
      logLevel: 'silent',
      write: false,
    })
    const code = result.outputFiles[0]?.text
    if (!code) throw new Error('esbuild produced no AgentRuntime bundle')
    return await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as BundledAgentModules
  })()
  return bundled
}

const config: AgentConfig = {
  provider: 'deepseek',
  apiKey: 'test-key',
  baseUrl: 'https://example.invalid/chat/completions',
  model: 'deepseek-flash',
  reasoningEffort: 'high',
  subagentConcurrency: 3,
}
const allTools: ToolList = [...generalTools, ...projectTools, ...subagentTools, ...generalSubagentTools]
const notesApp: AppInfo = { id: 'app-42', name: 'Notes', hasWorkspace: true, createdAt: 1, updatedAt: 2 }

interface SpyState {
  projectApp: number
  runSubagent: { task: string; app: AppInfo | undefined; turn: TurnAccounting | undefined }[]
  work: { action: WorkAction; brief: string | undefined; app: AppInfo | undefined }[]
  statuses: string[]
}

function makeSpies(): SpyState {
  return { projectApp: 0, runSubagent: [], work: [], statuses: [] }
}

function makeHooks(spies: SpyState): AgentHooks {
  return {
    onActivity: () => {},
    onEvent: async () => 0,
    onAppsChanged: async () => {},
    onAppSelected: () => {},
    confirm: async () => false,
    onTodo: async () => {},
    onWork: async (action, brief, app): Promise<WorkSessionResult> => {
      spies.work.push({ action, brief, app })
      return { status: 'idle' }
    },
  }
}

function makeRuntime(role: AgentRole, hooks: AgentHooks, spies: SpyState, app?: AppInfo): ToolRuntime {
  return {
    role,
    mode: role === 'general' || role === 'general-subagent' ? 'general' : 'app',
    hooks,
    networkRetry: () => ({}),
    appId: () => app?.id ?? 'no-app',
    fileTarget: () => ({ appId: app?.id, name: app?.name ?? 'general workspace' }),
    projectApp: async () => {
      spies.projectApp += 1
      if (!app) throw new Error('projectApp must not be called for a general-chat delegate')
      return app
    },
    planKey: () => 'test-plan',
    setStatus: (text) => { spies.statuses.push(text) },
    selectApp: async () => {},
    runSubagent: async (task, subagentApp, turn) => {
      spies.runSubagent.push({ task, app: subagentApp, turn })
      return { ok: true, report: 'fake report' }
    },
    getLastBuild: () => undefined,
    setLastBuild: () => {},
  }
}

function makeTurn(): TurnAccounting {
  return {
    usage: { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 },
    outputRate: new OutputRateAccumulator(),
  }
}

function systemPromptOf(jsonl: string): string {
  const line = jsonl.trim().split('\n')[0]
  const parsed: unknown = JSON.parse(line)
  if (!parsed || typeof parsed !== 'object' || !('role' in parsed) || parsed.role !== 'system'
    || !('content' in parsed) || typeof parsed.content !== 'string') {
    throw new Error('Serialized context must start with a system message')
  }
  return parsed.content
}

describe('executeAgentTool delegate and work dispatch', () => {
  it('general role delegate forwards the task, undefined App and turn without resolving a project', async () => {
    const { executeAgentTool } = await loadAgentModules()
    const spies = makeSpies()
    const hooks = makeHooks(spies)
    const runtime = makeRuntime('general', hooks, spies)
    const turn = makeTurn()
    const task = '  调研并比较两份资料（保持原文）  '
    const result = await executeAgentTool('delegate', { task }, config, generalTools, runtime, turn)
    assert.deepEqual(result, { ok: true, report: 'fake report' })
    assert.equal(spies.projectApp, 0)
    assert.equal(spies.runSubagent.length, 1)
    assert.equal(spies.runSubagent[0].task, task)
    assert.equal(spies.runSubagent[0].app, undefined)
    assert.equal(spies.runSubagent[0].turn, turn)
  })

  it('app role delegate resolves and passes the current AppInfo', async () => {
    const { executeAgentTool } = await loadAgentModules()
    const spies = makeSpies()
    const hooks = makeHooks(spies)
    const runtime = makeRuntime('app', hooks, spies, notesApp)
    const turn = makeTurn()
    const result = await executeAgentTool('delegate', { task: 'Add unit tests' }, config, projectTools, runtime, turn)
    assert.deepEqual(result, { ok: true, report: 'fake report' })
    assert.equal(spies.projectApp, 1)
    assert.equal(spies.runSubagent.length, 1)
    assert.equal(spies.runSubagent[0].task, 'Add unit tests')
    assert.equal(spies.runSubagent[0].app, notesApp)
    assert.equal(spies.runSubagent[0].turn, turn)
  })

  it('general work still reaches onWork while child roles never call runSubagent or onWork', async () => {
    const { executeAgentTool } = await loadAgentModules()
    const parentSpies = makeSpies()
    const parentRuntime = makeRuntime('general', makeHooks(parentSpies), parentSpies)
    const parentTurn = makeTurn()
    const status = await executeAgentTool('work', { action: 'status' }, config, generalTools, parentRuntime, parentTurn)
    assert.deepEqual(status, { status: 'idle' })
    assert.deepEqual(parentSpies.work, [{ action: 'status', brief: undefined, app: undefined }])

    for (const role of ['general-subagent', 'app-subagent'] as const) {
      const spies = makeSpies()
      const hooks = makeHooks(spies)
      const runtime = makeRuntime(role, hooks, spies, role === 'app-subagent' ? notesApp : undefined)
      const turn = makeTurn()
      await assert.rejects(
        executeAgentTool('delegate', { task: 'nested' }, config, allTools, runtime, turn),
        /not allowed/,
        `${role} delegate`,
      )
      await assert.rejects(
        executeAgentTool('work', { action: 'status' }, config, allTools, runtime, turn),
        /not allowed/,
        `${role} work`,
      )
      assert.equal(spies.runSubagent.length, 0, `${role} must not spawn a child`)
      assert.equal(spies.projectApp, 0, `${role} must not resolve a project`)
      assert.equal(spies.work.length, 0, `${role} must not reach work`)
    }
  })
})

describe('AgentRuntime subagent system prompts', () => {
  it('serializes the general subagent prompt and the App-bound subagent prompt for each role', async () => {
    const { AgentRuntime } = await loadAgentModules()
    const hooks = makeHooks(makeSpies())

    const generalRuntime = new AgentRuntime(hooks, undefined, 'general', 'general-session', 'general-subagent')
    const generalPrompt = systemPromptOf(generalRuntime.serializeContext())
    assert.equal(generalPrompt, generalSubagentPrompt)
    assert.notEqual(generalPrompt, generalSystemPrompt)
    assert.notEqual(generalPrompt, appSystemPrompt)

    const appRuntime = new AgentRuntime(hooks, notesApp, 'app', 'app-session', 'app-subagent')
    const appPrompt = systemPromptOf(appRuntime.serializeContext())
    assert.equal(appPrompt, `${subagentPrompt}\nCurrent App: "${notesApp.name}" (id: ${notesApp.id}).`)
    assert.notEqual(appPrompt, subagentPrompt)
    assert.notEqual(appPrompt, appSystemPrompt)
  })
})
