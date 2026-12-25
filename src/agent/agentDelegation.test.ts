import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type { AgentConfig, AppInfo } from '../shared/types.ts'
import type { ToolList } from './providers/types.ts'
import type { AgentHooks, AgentTelemetryEvent } from './contracts.ts'
import type { TurnAccounting } from './runtimeTypes.ts'
import { OutputRateAccumulator } from '../shared/outputRate.ts'
import { developmentModelFromConfig } from '../shared/development.ts'
import { AgentRoster } from '../app/developmentAgents.ts'
import { AgentRunTelemetry, queueDelegateTelemetry } from './agentTelemetry.ts'

interface BundledTools {
  prepareToolCall: (call: { id: string; function: { name: string; arguments: string } }, context: unknown) => {
    id: string
    run: () => Promise<unknown>
    denied: (message: string) => unknown
  }
  runToolBatch: (calls: unknown[], options: unknown) => Promise<{ id: string; output: unknown }[]>
}

let bundled: Promise<BundledTools> | undefined

function loadTools(): Promise<BundledTools> {
  bundled ??= (async () => {
    const root = fileURLToPath(new URL('../..', import.meta.url))
    const result = await build({
      stdin: {
        contents: [
          "export { prepareToolCall } from './src/agent/agentToolkit.ts'",
          "export { runToolBatch } from './src/agent/toolBatch.ts'",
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
    if (!code) throw new Error('esbuild produced no agentToolkit bundle')
    // The source uses extensionless imports that Node's strip-only loader cannot resolve statically.
    return await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as BundledTools
  })()
  return bundled
}

const app: AppInfo = { id: 'app-42', name: 'Notes', hasWorkspace: true, createdAt: 1, updatedAt: 2 }
const config: AgentConfig = {
  provider: 'deepseek',
  apiKey: 'test-key',
  baseUrl: 'https://example.invalid/chat/completions',
  model: 'deepseek-flash',
  reasoningEffort: 'high',
  subagentConcurrency: 3,
}
const roundTools = [{
  type: 'function',
  function: { name: 'delegate', description: '', parameters: { type: 'object', properties: {} } },
}] as unknown as ToolList

describe('reserved delegate failure paths', () => {
  it('fails a queued delegate immediately when the scheduler denies it before run', async () => {
    const { prepareToolCall, runToolBatch } = await loadTools()
    const roster = new AgentRoster()
    const events: AgentTelemetryEvent[] = []
    const hooks: AgentHooks = {
      onActivity: (event) => roster.activity(event),
      onAgent: (event) => { events.push(event); roster.apply(event) },
      onEvent: async () => 0,
      onAppsChanged: async () => {},
      onAppSelected: () => {},
      confirm: async () => false,
      onTodo: async () => {},
    }
    const main = new AgentRunTelemetry(hooks, 'main-owner', false)
    main.start(undefined, 1000)
    main.model(developmentModelFromConfig(config))
    hooks.onActivity({ owner: 'main-owner', subagent: false, kind: 'status', text: 'delegate' })
    const turn: TurnAccounting = {
      usage: { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 },
      outputRate: new OutputRateAccumulator(),
    }
    let ran = false
    const runtime = {
      role: 'app',
      mode: 'app',
      hooks,
      networkRetry: () => ({ signal: new AbortController().signal }),
      appId: () => app.id,
      fileTarget: () => ({ appId: app.id, name: app.name }),
      projectApp: async () => app,
      planKey: () => app.id,
      setStatus: () => {},
      selectApp: async () => {},
      runSubagent: async () => { ran = true; return { ok: true, report: 'ran' } },
      queueDelegate: (task: string) => queueDelegateTelemetry(hooks, task),
      recordWebRequest: () => {},
      getLastBuild: () => undefined,
      setLastBuild: () => {},
    }
    const step = prepareToolCall({
      id: 'call-1',
      function: { name: 'delegate', arguments: JSON.stringify({ task: 'Inspect logs' }) },
    }, {
      runtime, config, roundTools, statusPrefix: '', subagent: false,
      record: () => {}, turn, pendingScreenshots: [],
    })
    const queued = roster.view()
    assert.equal(queued.subagents.length, 1)
    assert.equal(queued.subagents[0].status, 'queued')
    assert.equal(queued.subagents[0].task, 'Inspect logs')
    const owner = queued.subagents[0].id

    const results = await runToolBatch([step], {
      role: 'app', roundTools, aborted: () => true, stopMessage: 'Kaiwu Craft was stopped by the user',
    })
    assert.equal(ran, false)
    assert.deepEqual(results.map((result) => result.id), ['call-1'])
    assert.deepEqual(results[0].output, { ok: false, error: 'Kaiwu Craft was stopped by the user' })
    const failed = roster.view()
    assert.equal(failed.subagents[0].status, 'failed')
    assert.equal(failed.subagents[0].error, 'Kaiwu Craft was stopped by the user')
    assert.equal(failed.subagents[0].finishedAt !== undefined, true)
    assert.equal(failed.subagents.filter((agent) => agent.status === 'queued').length, 0)
    assert.equal(events.filter((event) => event.owner === owner && event.kind === 'end').length, 1)
    assert.equal(failed.main?.status, 'running')
    assert.equal(failed.main?.action, 'delegate')
    assert.equal(failed.subagents[0].task, 'Inspect logs')
  })

  it('keeps a started child ending once when its own task reports the failure', async () => {
    const roster = new AgentRoster()
    const events: AgentTelemetryEvent[] = []
    const hooks: AgentHooks = {
      onActivity: (event) => roster.activity(event),
      onAgent: (event) => { events.push(event); roster.apply(event) },
      onEvent: async () => 0,
      onAppsChanged: async () => {},
      onAppSelected: () => {},
      confirm: async () => false,
      onTodo: async () => {},
    }
    const owner = queueDelegateTelemetry(hooks, 'Run child')
    const child = new AgentRunTelemetry(hooks, owner, true)
    child.start('Run child', 1200)
    child.model(developmentModelFromConfig(config))
    child.finish(false, new Error('provider failed'))
    const view = roster.view().subagents[0]
    assert.equal(view.status, 'failed')
    assert.equal(view.error, 'provider failed')
    assert.equal(events.filter((event) => event.owner === owner && event.kind === 'end').length, 1)
  })
})
