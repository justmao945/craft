import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { OutputRateAccumulator } from '../shared/outputRate.ts'
import { developmentModelFromConfig } from '../shared/development.ts'
import type { AgentTelemetryEvent } from './contracts.ts'
import type { TurnAccounting } from './runtimeTypes.ts'
import { AgentRunTelemetry, queueDelegateTelemetry, recordReportedRound } from './agentTelemetry.ts'

interface Events {
  list: AgentTelemetryEvent[]
  hook: { onAgent: (event: AgentTelemetryEvent) => void }
}

function capture(): Events {
  const list: AgentTelemetryEvent[] = []
  return { list, hook: { onAgent: (event) => { list.push(event) } } }
}

function makeTurn(): TurnAccounting {
  return {
    usage: { input: 0, output: 0, cache: 0, requests: 0, webRequests: 0 },
    outputRate: new OutputRateAccumulator(),
  }
}

describe('per-agent runtime telemetry', () => {
  it('keeps parent and parallel children independent while aggregate task totals sum every round', () => {
    const parentEvents = capture()
    const firstEvents = capture()
    const secondEvents = capture()
    const parent = new AgentRunTelemetry(parentEvents.hook, 'parent', false)
    const first = new AgentRunTelemetry(firstEvents.hook, 'child-a', true)
    const second = new AgentRunTelemetry(secondEvents.hook, 'child-b', true)
    const shared = makeTurn()
    parent.start(undefined, 1000)
    first.start('Research A', 1100)
    second.start('Research B', 1200)
    parent.model(developmentModelFromConfig({ provider: 'deepseek', model: 'deepseek-flash' }))
    first.model(developmentModelFromConfig({ provider: 'opencode-go', model: 'deepseek-v4.1-flash' }))
    second.model(developmentModelFromConfig({ provider: 'kimi-code', model: 'k3.2-flash' }))

    const parentRound = recordReportedRound(shared, parent, {
      provider: 'deepseek', model: 'deepseek-flash', promptTokens: 1000, completionTokens: 100,
      cacheHitTokens: 400, generationMs: 2000, startedAt: 2000,
    })
    recordReportedRound(shared, first, {
      provider: 'opencode-go', model: 'deepseek-v4.1-flash', promptTokens: 2000, completionTokens: 200,
      cacheHitTokens: 0, generationMs: 1000, startedAt: 2000,
    })
    recordReportedRound(shared, second, {
      provider: 'kimi-code', model: 'k3.2-flash', promptTokens: 500, completionTokens: 50,
      cacheHitTokens: 250, generationMs: 500, startedAt: 2000,
    })

    assert.equal(parentRound.input, 1000)
    assert.equal(shared.usage.input, 3500)
    assert.equal(shared.usage.output, 350)
    assert.equal(shared.usage.cache, 650)
    assert.equal(shared.usage.requests, 3)
    assert.ok(Math.abs((shared.usage.outputRate ?? 0) - 100) < 1e-9, 'aggregate rate mixes every agent')

    const usageOf = (events: AgentTelemetryEvent[]) =>
      events.filter((event): event is Extract<AgentTelemetryEvent, { kind: 'usage' }> => event.kind === 'usage').at(-1)?.usage
    const parentUsage = usageOf(parentEvents.list)
    const firstUsage = usageOf(firstEvents.list)
    const secondUsage = usageOf(secondEvents.list)
    assert.deepEqual(
      parentUsage && { input: parentUsage.input, output: parentUsage.output, cache: parentUsage.cache, context: parentUsage.context, requests: parentUsage.requests, rate: parentUsage.outputRate },
      { input: 1000, output: 100, cache: 400, context: 1000, requests: 1, rate: 50 },
    )
    assert.deepEqual(
      firstUsage && { input: firstUsage.input, output: firstUsage.output, cache: firstUsage.cache, context: firstUsage.context, requests: firstUsage.requests, rate: firstUsage.outputRate },
      { input: 2000, output: 200, cache: 0, context: 2000, requests: 1, rate: 200 },
    )
    assert.deepEqual(
      secondUsage && { input: secondUsage.input, output: secondUsage.output, cache: secondUsage.cache, context: secondUsage.context, requests: secondUsage.requests, rate: secondUsage.outputRate },
      { input: 500, output: 50, cache: 250, context: 500, requests: 1, rate: 100 },
    )
    assert.equal(parentEvents.list[0].kind, 'start')
    assert.equal(firstEvents.list[0].kind, 'start')
    assert.equal(secondEvents.list[0].kind, 'start')
  })

  it('records a direct web request on the calling agent without touching the shared task total', () => {
    const events = capture()
    const child = new AgentRunTelemetry(events.hook, 'child', true)
    const shared = makeTurn()
    child.start('Check the web', 10)
    child.model(developmentModelFromConfig({ provider: 'deepseek', model: 'deepseek-flash' }))
    child.recordWebRequest({ provider: 'deepseek', model: 'deepseek-flash' })
    const usage = events.list.filter((event) => event.kind === 'usage').at(-1)
    assert.equal(usage?.kind === 'usage' && usage.usage.webRequests, 1)
    assert.equal(usage?.kind === 'usage' && usage.usage.requests, 0)
    assert.equal(shared.usage.webRequests, 0)
  })

  it('resets own accounting when a reused main runtime starts another run', () => {
    const events = capture()
    const main = new AgentRunTelemetry(events.hook, 'main', false)
    main.start(undefined, 1)
    recordReportedRound(makeTurn(), main, {
      provider: 'deepseek', model: 'deepseek-flash', promptTokens: 700, completionTokens: 70,
      cacheHitTokens: 100, generationMs: 1000, startedAt: 100,
    })
    main.finish(true)
    main.start(undefined, 2)
    recordReportedRound(makeTurn(), main, {
      provider: 'deepseek', model: 'deepseek-flash', promptTokens: 30, completionTokens: 3,
      cacheHitTokens: 0, generationMs: 1000, startedAt: 200,
    })
    const last = events.list.filter((event) => event.kind === 'usage').at(-1)
    assert.equal(last?.kind === 'usage' && last.usage.input, 30)
    assert.equal(last?.kind === 'usage' && last.usage.requests, 1)
    assert.equal(last?.kind === 'usage' && last.usage.context, 30)
  })

  it('reserves a stable queued owner for a delegate before it starts', () => {
    const events = capture()
    const first = queueDelegateTelemetry(events.hook, 'Research API')
    const second = queueDelegateTelemetry(events.hook, 'Write tests')
    assert.notEqual(first, second)
    assert.deepEqual(events.list, [
      { owner: first, kind: 'queued', task: 'Research API' },
      { owner: second, kind: 'queued', task: 'Write tests' },
    ])
  })
})
