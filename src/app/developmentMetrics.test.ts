import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { developmentModelFromConfig } from '../shared/development.ts'
import type { DevelopmentModel } from '../shared/development.ts'
import { addCost, modelCost, webRequestCost } from '../shared/pricing.ts'
import type { CostSummary } from '../shared/pricing.ts'

interface Metric {
  key: string
  label: string
  value: string
}

interface Usage extends CostSummary {
  input: number
  output: number
  cache: number
  cacheRate: number
  requests: number
  webRequests?: number
  startedAt?: number
}

interface DevelopmentMetrics {
  formatUsageCost: (usage: CostSummary | undefined) => string
  agentMetrics: (agent: {
    id: string
    role: 'main'
    status: 'completed'
    startedAt: number
    finishedAt: number
    model: DevelopmentModel
    usage: Usage
  }) => Metric[]
  taskTotalMetrics: (project: {
    taskUsage: Usage
    startedAt: number
    completed: boolean
    state: 'idle'
  }) => Metric[]
}

let enMetrics: Promise<DevelopmentMetrics> | undefined
let zhMetrics: Promise<DevelopmentMetrics> | undefined

function loadMetrics(locale: 'en-US' | 'zh-CN'): Promise<DevelopmentMetrics> {
  const cached = locale === 'en-US' ? enMetrics : zhMetrics
  if (cached) return cached
  const pending = (async () => {
    const root = fileURLToPath(new URL('../..', import.meta.url))
    const result = await build({
      stdin: {
        contents: [
          "export { formatUsageCost } from './apps/development/metrics.ts'",
          "export { agentMetrics, taskTotalMetrics } from './apps/development/agentView.ts'",
        ].join('\n'),
        resolveDir: root,
        loader: 'ts',
      },
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node24',
      define: { 'navigator.language': JSON.stringify(locale) },
      logLevel: 'silent',
      write: false,
    })
    const code = result.outputFiles[0]?.text
    if (!code) throw new Error('esbuild produced no Development metrics bundle')
    // The App uses extensionless imports that Node's strip-only loader cannot resolve statically.
    return await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as DevelopmentMetrics
  })()
  if (locale === 'en-US') enMetrics = pending
  else zhMetrics = pending
  return pending
}

function kimiTokenUsage(): CostSummary {
  const summary: CostSummary = {}
  addCost(summary, modelCost('kimi-code', 'k3.1-pro', {
    promptTokens: 1_000_000, cacheHitTokens: 800_000, completionTokens: 100_000,
  }))
  return summary
}

function kimiUsageWithWebRequest(): CostSummary {
  const summary = kimiTokenUsage()
  addCost(summary, webRequestCost('kimi-code', 'k3.1-pro'))
  return summary
}

function agentAndTaskUsage(summary: CostSummary): Usage {
  return {
    startedAt: 1, input: 1_000_000, output: 100_000, cache: 800_000, cacheRate: 80,
    requests: 1, webRequests: 1, ...summary,
  }
}

describe('Development cost formatting', () => {
  it('shows only the computed CNY cost for ordinary model-only Kimi usage', async () => {
    const en = await loadMetrics('en-US')
    assert.equal(en.formatUsageCost(kimiTokenUsage()), '¥10.44')
    assert.equal(en.formatUsageCost({ cost: 1.232, currency: 'CNY' }), '¥1.23')
  })

  it('shows known Kimi token money plus an unpriced-fee marker when a web request is billed', async () => {
    const en = await loadMetrics('en-US')
    const zh = await loadMetrics('zh-CN')
    const summary = kimiUsageWithWebRequest()
    assert.equal(en.formatUsageCost(summary), '¥10.44 · excl. unpriced fees')
    assert.equal(zh.formatUsageCost(summary), '¥10.44 · 含未定价费用')

    const model = developmentModelFromConfig({ provider: 'kimi-code', model: 'k3.1-pro' })
    const agent = {
      id: 'main', role: 'main' as const, status: 'completed' as const,
      startedAt: 1, finishedAt: 2, model, usage: agentAndTaskUsage(summary),
    }
    assert.equal(
      en.agentMetrics(agent).find((metric) => metric.key === 'cost')?.value,
      '¥10.44 · excl. unpriced fees',
    )
    const aggregate = en.taskTotalMetrics({
      taskUsage: agentAndTaskUsage(summary),
      startedAt: 1,
      completed: true,
      state: 'idle',
    })
    assert.equal(
      aggregate.find((metric) => metric.key === 'cost')?.value,
      '¥10.44 · excl. unpriced fees',
    )
  })

  it('keeps CNY and USD separate and marks partial-unpriced mixed usage', async () => {
    const en = await loadMetrics('en-US')
    const zh = await loadMetrics('zh-CN')
    const mixed: CostSummary = { costs: { CNY: 1, USD: 0.15 }, costUnavailable: true }
    assert.equal(en.formatUsageCost(mixed), '¥1.00 · $0.150 · excl. unpriced fees')
    assert.equal(zh.formatUsageCost(mixed), '¥1.00 · $0.150 · 含未定价费用')
    assert.equal(
      en.formatUsageCost({ cost: 0.5, currency: 'USD', costUnavailable: true }),
      '$0.500 · excl. unpriced fees',
    )
  })
})
