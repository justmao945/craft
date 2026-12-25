import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { OutputRateAccumulator } from '../shared/outputRate.ts'
import { developmentModelFromConfig } from '../shared/development.ts'
import type { AgentActivity, AgentTelemetryEvent } from '../agent/contracts.ts'
import { AgentRunTelemetry, preflightSubagent, queueDelegateTelemetry, recordReportedRound } from '../agent/agentTelemetry.ts'
import type { TurnAccounting } from '../agent/runtimeTypes.ts'
import { AgentRoster, agentUsageView, mainAgentOf } from './developmentAgents.ts'
import type { DevelopmentModel } from '../shared/development.ts'

interface Wire {
  roster: AgentRoster
  hooks: { onAgent: (event: AgentTelemetryEvent) => void; onActivity: (event: AgentActivity) => void }
}

function wire(): Wire {
  const roster = new AgentRoster()
  return {
    roster,
    hooks: {
      onAgent: (event) => roster.apply(event),
      onActivity: (event) => roster.activity(event),
    },
  }
}

function makeTurn(): TurnAccounting {
  return {
    usage: { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 },
    outputRate: new OutputRateAccumulator(),
  }
}

const savedModel: DevelopmentModel = developmentModelFromConfig({ provider: 'deepseek', model: 'deepseek-flash' })
const subagentModel: DevelopmentModel = developmentModelFromConfig({ provider: 'opencode-go', model: 'deepseek-v4.1-flash' })
const kimiModel: DevelopmentModel = developmentModelFromConfig({ provider: 'kimi-code', model: 'k3.2-flash' })

describe('development agent roster mapping', () => {
  it('maps queued delegates to running and terminal cards with independent models, actions and usage', () => {
    const { roster, hooks } = wire()
    const turn = makeTurn()
    const main = new AgentRunTelemetry(hooks, 'main-owner', false)
    const firstOwner = queueDelegateTelemetry(hooks, 'Research the internal API and report findings')
    const secondOwner = queueDelegateTelemetry(hooks, 'Add focused tests for the parser')
    const first = new AgentRunTelemetry(hooks, firstOwner, true)
    const second = new AgentRunTelemetry(hooks, secondOwner, true)
    main.start(undefined, 1000)
    main.model(savedModel)
    hooks.onActivity({ owner: 'main-owner', subagent: false, kind: 'status', text: 'Agent round 1: reasoning' })
    assert.deepEqual(roster.view().subagents.map((agent) => agent.status), ['queued', 'queued'])
    assert.equal(roster.view().subagents[0].model, undefined, 'queued children never invent a started model')

    first.start('Research the internal API and report findings', 1100)
    first.model(subagentModel)
    hooks.onActivity({ owner: firstOwner, subagent: true, kind: 'status', text: 'Subagent: Agent round 1: generating' })
    recordReportedRound(turn, main, {
      provider: 'deepseek', model: 'deepseek-flash', promptTokens: 1000, completionTokens: 100,
      cacheHitTokens: 400, generationMs: 2000, startedAt: 2000,
    })
    recordReportedRound(turn, first, {
      provider: 'opencode-go', model: 'deepseek-v4.1-flash', promptTokens: 2000, completionTokens: 200,
      cacheHitTokens: 0, generationMs: 1000, startedAt: 2000,
    })
    let view = roster.view()
    assert.equal(view.main?.status, 'running')
    assert.equal(view.main?.model?.modelName, 'DeepSeek Flash')
    assert.equal(view.main?.action, 'Agent round 1: reasoning')
    assert.equal(view.main?.usage?.input, 1000)
    assert.equal(view.main?.usage?.context, 1000)
    assert.equal(view.subagents[0].status, 'running')
    assert.equal(view.subagents[0].model?.modelName, 'DeepSeek V4.1 Flash')
    assert.equal(view.subagents[0].action, 'Subagent: Agent round 1: generating')
    assert.equal(view.subagents[0].usage?.input, 2000)
    assert.equal(view.subagents[0].usage?.context, 2000)
    assert.equal(view.subagents[1].status, 'queued')
    assert.equal(view.subagents[1].model, undefined)
    assert.equal(view.subagents[1].usage, undefined)
    assert.equal(view.subagents[1].task, 'Add focused tests for the parser')

    second.start('Add focused tests for the parser', 2100)
    second.model(kimiModel)
    hooks.onActivity({ owner: secondOwner, subagent: true, kind: 'status', text: 'Subagent: Agent round 1: reasoning' })
    hooks.onActivity({ owner: firstOwner, subagent: true, kind: 'retry', retryId: 'first:1', text: 'Subagent: Network retry 1/5' })
    recordReportedRound(turn, second, {
      provider: 'kimi-code', model: 'k3.2-flash', promptTokens: 500, completionTokens: 50,
      cacheHitTokens: 250, generationMs: 500, startedAt: 2200,
    })
    view = roster.view()
    assert.equal(view.subagents[0].retrying, true)
    assert.equal(view.subagents[0].action, 'Subagent: Network retry 1/5')
    assert.equal(view.subagents[1].action, 'Subagent: Agent round 1: reasoning')
    assert.equal(view.subagents[1].usage?.input, 500)
    assert.equal(view.subagents[1].usage?.outputRate, 100)
    assert.equal(turn.usage.input, 3500, 'aggregate task usage still sums every agent')

    hooks.onActivity({ owner: firstOwner, subagent: true, kind: 'retryEnd', retryId: 'first:1' })
    first.finish(true)
    second.finish(false, new Error('parser test failed'))
    view = roster.view()
    assert.equal(view.subagents[0].status, 'completed')
    assert.equal(view.subagents[0].finishedAt !== undefined, true)
    assert.equal(view.subagents[0].retrying, undefined)
    assert.equal(view.subagents[0].usage?.input, 2000, 'completed child keeps its own usage while run is active')
    assert.equal(view.subagents[1].status, 'failed')
    assert.equal(view.subagents[1].error, 'parser test failed')
    assert.equal(view.subagents[1].usage?.input, 500)

    roster.reset()
    assert.deepEqual(roster.view(), { main: undefined, subagents: [] })
    main.start(undefined, 3000)
    assert.deepEqual(roster.view().subagents, [], 'a new run starts without the previous children')
  })

  it('keeps main activity separate from child activity and falls back to an idle saved-route card', () => {
    const { roster, hooks } = wire()
    const main = new AgentRunTelemetry(hooks, 'main-owner', false)
    main.start(undefined, 1000)
    main.model(savedModel)
    const childOwner = queueDelegateTelemetry(hooks, 'Child task')
    const child = new AgentRunTelemetry(hooks, childOwner, true)
    child.start('Child task', 1100)
    child.model(subagentModel)
    hooks.onActivity({ owner: 'main-owner', subagent: false, kind: 'status', text: 'delegate' })
    hooks.onActivity({ owner: childOwner, subagent: true, kind: 'status', text: 'Subagent: Agent round 1: generating' })
    const view = roster.view()
    assert.equal(view.main?.action, 'delegate')
    assert.equal(view.subagents[0].action, 'Subagent: Agent round 1: generating')

    main.finish(true)
    assert.equal(roster.view().main?.status, 'completed')
    roster.reset()
    const idle = mainAgentOf(undefined, 'idle', savedModel)
    assert.deepEqual(idle, { id: 'main', role: 'main', status: 'idle', model: savedModel })
    const active = mainAgentOf(
      { id: 'main-owner', role: 'main', status: 'running', startedAt: 5, action: 'file' },
      'running',
      savedModel,
      { action: 'fallback', startedAt: 10 },
    )
    assert.equal(active.startedAt, 5)
    assert.equal(active.action, 'file')
    assert.equal(active.model, savedModel)
    const queued = mainAgentOf(undefined, 'queued', savedModel)
    assert.equal(queued.status, 'queued')
    assert.equal(queued.model, savedModel)
  })

  it('finalizes a queued child that never started and sanitizes usage fields honestly', () => {
    const { roster, hooks } = wire()
    const main = new AgentRunTelemetry(hooks, 'main-owner', false)
    main.start(undefined, 1000)
    const childOwner = queueDelegateTelemetry(hooks, 'Never started')
    roster.apply({
      owner: childOwner, subagent: true, kind: 'usage',
      usage: { input: 100, output: 20, cache: 200, requests: 1, context: -1, outputRate: Number.NaN, cost: 0.125, currency: 'USD' },
    })
    assert.equal(roster.view().subagents[0].usage?.cache, 100, 'cache is clamped to prompt tokens')
    assert.equal(roster.view().subagents[0].usage?.context, undefined)
    assert.equal(roster.view().subagents[0].usage?.outputRate, undefined)
    main.finish(true)
    const failed = roster.view().subagents[0]
    assert.equal(failed.status, 'failed')
    assert.equal(failed.finishedAt !== undefined, true)
    assert.match(failed.error ?? '', /Run ended before this subagent finished/)
  })

  it('fails a reserved delegate immediately on preflight failure while the parent keeps running', async () => {
    const { roster, hooks } = wire()
    const main = new AgentRunTelemetry(hooks, 'main-owner', false)
    main.start(undefined, 1000)
    main.model(savedModel)
    hooks.onActivity({ owner: 'main-owner', subagent: false, kind: 'status', text: 'delegate' })
    const owner = queueDelegateTelemetry(hooks, 'Inspect logs')
    const succeededOwner = queueDelegateTelemetry(hooks, 'Would succeed')
    const succeededBefore = roster.view().subagents.map((agent) => agent.id)
    await preflightSubagent({
      role: 'app', hasTurn: true, aborted: () => false, stopMessage: 'Kaiwu Craft was stopped by the user',
      loadConfig: async () => ({ apiKey: 'test-key' }), hooks, owner: succeededOwner,
    })
    assert.deepEqual(roster.view().subagents.map((agent) => agent.id), succeededBefore)
    assert.equal(roster.view().subagents[1].status, 'queued', 'successful preflight leaves the child for its start event')

    const before = Date.now()
    await assert.rejects(preflightSubagent({
      role: 'app', hasTurn: true, aborted: () => false, stopMessage: 'Kaiwu Craft was stopped by the user',
      loadConfig: async () => ({ apiKey: '' }), hooks, owner,
    }), /Add a model API key in Kaiwu Craft settings first/)
    let view = roster.view()
    assert.equal(view.subagents[0].status, 'failed')
    assert.equal(view.subagents[0].error, 'Add a model API key in Kaiwu Craft settings first')
    assert.ok((view.subagents[0].finishedAt ?? 0) >= before)
    assert.equal(view.subagents[1].status, 'queued')
    assert.equal(view.main?.status, 'running', 'the parent agent is unaffected')
    assert.equal(view.main?.action, 'delegate')

    const unreadableOwner = queueDelegateTelemetry(hooks, 'Read config')
    await assert.rejects(preflightSubagent({
      role: 'app', hasTurn: true, aborted: () => false, stopMessage: 'Kaiwu Craft was stopped by the user',
      loadConfig: async () => { throw new Error('subagent config unreadable') }, hooks, owner: unreadableOwner,
    }), /subagent config unreadable/)
    const abortedOwner = queueDelegateTelemetry(hooks, 'Aborted before start')
    await assert.rejects(preflightSubagent({
      role: 'app', hasTurn: true, aborted: () => true, stopMessage: 'Kaiwu Craft was stopped by the user',
      loadConfig: async () => ({ apiKey: 'test-key' }), hooks, owner: abortedOwner,
    }), /Kaiwu Craft was stopped by the user/)
    view = roster.view()
    assert.equal(view.subagents[2].status, 'failed')
    assert.equal(view.subagents[2].error, 'subagent config unreadable')
    assert.equal(view.subagents[3].status, 'failed')
    assert.equal(view.subagents[3].error, 'Kaiwu Craft was stopped by the user')
    assert.equal(view.subagents.filter((agent) => agent.status === 'queued').length, 1, 'only the successful preflight stays queued')
    assert.equal(view.main?.status, 'running')
  })

  it('sanitizes independent usage views without inventing costs or context', () => {
    assert.equal(agentUsageView(undefined), undefined)
    assert.deepEqual(agentUsageView({ input: 100, output: 20, cache: 25, requests: 1 }), {
      input: 100, output: 20, cache: 25, cacheRate: 25, requests: 1,
    })
    const mixed = agentUsageView({
      input: 100, output: 20, cache: 10, requests: 2, context: 900, liveOutputRate: 12.5,
      costs: { CNY: 0.12, USD: 0.03 },
    })
    assert.deepEqual(mixed?.costs, { CNY: 0.12, USD: 0.03 })
    assert.equal(mixed?.cost, undefined)
    assert.equal(mixed?.context, 900)
    assert.equal(mixed?.liveOutputRate, 12.5)
    const unpriced = agentUsageView({ input: 10, output: 1, cache: 0, requests: 1, costUnavailable: true })
    assert.equal(unpriced?.costUnavailable, true)
  })
})
