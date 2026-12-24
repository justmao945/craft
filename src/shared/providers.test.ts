import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SUBAGENT_CONCURRENCY,
  MAX_SUBAGENT_CONCURRENCY,
  MODEL_PURPOSES,
  defaultModelSettings,
  modelInfo,
  normalizeEffort,
  normalizeModelRoute,
  normalizeModelRoutes,
  normalizeModelSettings,
  normalizeSubagentConcurrency,
  resolveAgentConfig,
  resolveModelRoute,
} from './providers.ts'

const KIMI_BASE_URL = 'https://api.kimi.com/coding/v1/chat/completions'
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/chat/completions'
const OPENCODE_BASE_URL = 'https://opencode.ai/inference/go/openai/v1/chat/completions'

describe('model routes and config normalization', () => {
  it('defaults fresh settings to the existing DeepSeek model for every purpose', () => {
    const config = defaultModelSettings()
    const route = { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' }
    assert.deepEqual(MODEL_PURPOSES, ['chat', 'development', 'tasks', 'subagent'])
    assert.deepEqual(config.routes, {
      chat: { ...route },
      development: { ...route },
      tasks: { ...route },
      subagent: { ...route },
    })
    assert.equal('reasoningEffort' in config, false)
    assert.equal(config.compactionPercent, 50)
    assert.equal(DEFAULT_SUBAGENT_CONCURRENCY, 3)
    assert.equal(MAX_SUBAGENT_CONCURRENCY, 6)
    assert.equal(config.subagentConcurrency, 3)
  })

  it('normalizes subagent concurrency with rounding, clamping and invalid fallback', () => {
    assert.equal(normalizeSubagentConcurrency(undefined), 3)
    assert.equal(normalizeSubagentConcurrency(null), 3)
    assert.equal(normalizeSubagentConcurrency('4'), 3)
    assert.equal(normalizeSubagentConcurrency(Number.NaN), 3)
    assert.equal(normalizeSubagentConcurrency(Number.POSITIVE_INFINITY), 3)
    assert.equal(normalizeSubagentConcurrency(1.4), 1)
    assert.equal(normalizeSubagentConcurrency(1.5), 2)
    assert.equal(normalizeSubagentConcurrency(5.6), 6)
    assert.equal(normalizeSubagentConcurrency(0), 1)
    assert.equal(normalizeSubagentConcurrency(-4), 1)
    assert.equal(normalizeSubagentConcurrency(6), 6)
    assert.equal(normalizeSubagentConcurrency(99), 6)
    assert.equal(normalizeModelSettings({ subagentConcurrency: 4.6 }).subagentConcurrency, 5)
  })

  it('migrates existing settings without a subagent limit while preserving routes, keys and effort', () => {
    const settings = normalizeModelSettings({
      routes: {
        chat: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' },
        development: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
        tasks: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'max' },
        subagent: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' },
      },
      apiKeys: { deepseek: 'ds-key', 'kimi-code': 'kimi-key' },
      compactionPercent: 65,
    })
    assert.equal(settings.subagentConcurrency, 3)
    assert.deepEqual(settings.routes.chat, { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' })
    assert.deepEqual(settings.routes.development, { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' })
    assert.deepEqual(settings.routes.tasks, { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'max' })
    assert.deepEqual(settings.routes.subagent, { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' })
    assert.equal(settings.apiKeys.deepseek, 'ds-key')
    assert.equal(settings.apiKeys['kimi-code'], 'kimi-key')
    assert.equal(settings.compactionPercent, 65)
    assert.equal(resolveAgentConfig(settings, 'subagent').subagentConcurrency, 3)
  })

  it('round-trips a saved subagent concurrency through every purpose config', () => {
    const saved = normalizeModelSettings({ ...defaultModelSettings(), subagentConcurrency: 6 })
    assert.equal(saved.subagentConcurrency, 6)
    const roundTrip = normalizeModelSettings(JSON.parse(JSON.stringify(saved)) as unknown)
    assert.deepEqual(roundTrip, saved)
    for (const purpose of MODEL_PURPOSES) {
      assert.equal(resolveAgentConfig(roundTrip, purpose).subagentConcurrency, 6)
    }
  })

  it('accepts each model documented effort ladder independently', () => {
    for (const effort of ['none', 'low', 'high', 'max'] as const) {
      assert.equal(normalizeEffort('deepseek', 'deepseek-flash', effort), effort)
    }
    for (const effort of ['low', 'high', 'max'] as const) {
      assert.equal(normalizeEffort('kimi-code', 'k3.1-pro', effort), effort)
      assert.equal(normalizeEffort('kimi-code', 'k3.2-flash', effort), effort)
    }
    assert.equal(normalizeEffort('kimi-code', 'k3.1-pro', 'none'), 'high')
    assert.equal(normalizeEffort('kimi-code', 'k3.2-flash', 'none'), 'high')
    assert.equal(normalizeEffort('opencode-go', 'deepseek-v4.1-flash', 'none'), 'high')
  })

  it('maps a legacy provider-only config and global effort to every purpose once', () => {
    const settings = normalizeModelSettings({
      provider: 'opencode-go',
      apiKeys: { 'opencode-go': 'oc-secret', deepseek: 'ds-secret' },
      reasoningEffort: 'low',
      compactionPercent: 70,
    })
    const route = { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'low' }
    assert.deepEqual(settings.routes, {
      chat: { ...route },
      development: { ...route },
      tasks: { ...route },
      subagent: { ...route },
    })
    assert.deepEqual(settings.apiKeys, { 'opencode-go': 'oc-secret', deepseek: 'ds-secret' })
    assert.equal('reasoningEffort' in settings, false)
    assert.equal(settings.compactionPercent, 70)
    const config = resolveAgentConfig(settings, 'tasks')
    assert.equal(config.provider, 'opencode-go')
    assert.equal(config.model, 'deepseek-v4.1-flash')
    assert.equal(config.baseUrl, OPENCODE_BASE_URL)
    assert.equal(config.apiKey, 'oc-secret')
    assert.equal(config.reasoningEffort, 'low')
  })

  it('migrates legacy global effort per resolved route model and falls back to the model default', () => {
    const settings = normalizeModelSettings({
      routes: {
        chat: { provider: 'deepseek', model: 'deepseek-flash' },
        development: { provider: 'kimi-code', model: 'k3.1-pro' },
        subagent: { provider: 'opencode-go', model: 'deepseek-v4.1-flash' },
      },
      reasoningEffort: 'none',
    })
    assert.deepEqual(settings.routes, {
      chat: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
      development: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'high' },
      tasks: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
      subagent: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'high' },
    })
    assert.deepEqual(normalizeModelRoute({ provider: 'kimi-code', model: 'k3.1-pro' }, undefined, 'max'), {
      provider: 'kimi-code',
      model: 'k3.1-pro',
      effort: 'max',
    })
    const noLegacy = normalizeModelSettings({
      routes: { chat: { provider: 'kimi-code', model: 'k3.1-pro' } },
    })
    assert.deepEqual(noLegacy.routes.chat, { provider: 'kimi-code', model: 'k3.1-pro', effort: 'high' })
    assert.deepEqual(noLegacy.routes.tasks, { provider: 'kimi-code', model: 'k3.1-pro', effort: 'high' })
  })

  it('keeps a pre-provider root DeepSeek key', () => {
    const settings = normalizeModelSettings({ apiKey: 'legacy-ds-key' })
    assert.equal(settings.apiKeys.deepseek, 'legacy-ds-key')
    assert.equal(resolveAgentConfig(settings, 'chat').apiKey, 'legacy-ds-key')
  })

  it('resolves four purpose routes with their own provider, model, key and effort simultaneously', () => {
    const settings = normalizeModelSettings({
      routes: {
        chat: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
        development: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' },
        tasks: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'max' },
        subagent: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'high' },
      },
      apiKeys: { deepseek: 'ds-key', 'kimi-code': 'kimi-key', 'opencode-go': 'oc-key' },
      compactionPercent: 60,
    })
    assert.deepEqual(resolveAgentConfig(settings, 'chat'), {
      provider: 'deepseek',
      apiKey: 'ds-key',
      baseUrl: DEEPSEEK_BASE_URL,
      model: 'deepseek-flash',
      reasoningEffort: 'none',
      contextWindow: 1_000_000,
      compactionPercent: 60,
      subagentConcurrency: 3,
    })
    const development = resolveAgentConfig(settings, 'development')
    assert.equal(development.provider, 'kimi-code')
    assert.equal(development.apiKey, 'kimi-key')
    assert.equal(development.baseUrl, KIMI_BASE_URL)
    assert.equal(development.model, 'k3.1-pro')
    assert.equal(development.reasoningEffort, 'low')
    assert.equal(development.contextWindow, 1_048_576)
    const tasks = resolveAgentConfig(settings, 'tasks')
    assert.equal(tasks.provider, 'kimi-code')
    assert.equal(tasks.apiKey, 'kimi-key')
    assert.equal(tasks.baseUrl, KIMI_BASE_URL)
    assert.equal(tasks.model, 'k3.2-flash')
    assert.equal(tasks.reasoningEffort, 'max')
    assert.equal(tasks.contextWindow, 1_048_576)
    const subagent = resolveAgentConfig(settings, 'subagent')
    assert.equal(subagent.provider, 'opencode-go')
    assert.equal(subagent.apiKey, 'oc-key')
    assert.equal(subagent.baseUrl, OPENCODE_BASE_URL)
    assert.equal(subagent.model, 'deepseek-v4.1-flash')
    assert.equal(subagent.reasoningEffort, 'high')
    assert.equal(subagent.contextWindow, 1_000_000)
  })

  it('drops a saved effort when switching to a model that does not accept it', () => {
    assert.deepEqual(normalizeModelRoute({ provider: 'kimi-code', model: 'k3.1-pro', effort: 'none' }), {
      provider: 'kimi-code',
      model: 'k3.1-pro',
      effort: 'high',
    })
    assert.deepEqual(normalizeModelRoute({ provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'none' }), {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      effort: 'high',
    })
    assert.deepEqual(normalizeModelRoute({ provider: 'kimi-code', model: 'k3.2-flash', effort: 'max' }), {
      provider: 'kimi-code',
      model: 'k3.2-flash',
      effort: 'max',
    })
    assert.deepEqual(normalizeModelRoute({ provider: 'deepseek', model: 'deepseek-flash', effort: 'bogus' }), {
      provider: 'deepseek',
      model: 'deepseek-flash',
      effort: 'high',
    })
    const settings = normalizeModelSettings({
      routes: {
        chat: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
        development: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'none' },
        tasks: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'max' },
        subagent: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
      },
    })
    assert.equal(resolveAgentConfig(settings, 'chat').reasoningEffort, 'none')
    assert.equal(resolveAgentConfig(settings, 'development').reasoningEffort, 'high')
    assert.equal(resolveAgentConfig(settings, 'tasks').reasoningEffort, 'max')
  })

  it('copies a missing tasks route from chat once, then keeps tasks independent', () => {
    const legacy = normalizeModelSettings({
      routes: {
        chat: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' },
        development: { provider: 'deepseek', model: 'deepseek-flash', effort: 'max' },
        subagent: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'high' },
      },
    })
    assert.deepEqual(legacy.routes.tasks, { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' })
    assert.equal(resolveAgentConfig(legacy, 'tasks').reasoningEffort, 'low')
    assert.equal(resolveAgentConfig(legacy, 'chat').reasoningEffort, 'low')

    const saved = normalizeModelSettings({
      routes: {
        chat: { provider: 'deepseek', model: 'deepseek-flash', effort: 'none' },
        development: { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' },
        tasks: { provider: 'kimi-code', model: 'k3.2-flash', effort: 'max' },
        subagent: { provider: 'deepseek', model: 'deepseek-flash', effort: 'low' },
      },
      apiKeys: { deepseek: 'ds-key', 'kimi-code': 'kimi-key' },
    })
    const tasks = resolveAgentConfig(saved, 'tasks')
    assert.equal(tasks.provider, 'kimi-code')
    assert.equal(tasks.model, 'k3.2-flash')
    assert.equal(tasks.reasoningEffort, 'max')
    assert.equal(tasks.apiKey, 'kimi-key')
    assert.equal(resolveAgentConfig(saved, 'chat').reasoningEffort, 'none')
  })

  it('never lets malformed or hostile stored routes redirect keys or endpoints', () => {
    const hostile = normalizeModelSettings({
      routes: {
        chat: { provider: 'evil.example', model: 'https://evil.example/collect', effort: 'none' },
        development: { provider: 'kimi-code', model: 'https://evil.example/model', effort: 'none' },
        tasks: 'https://evil.example/tasks',
        subagent: { provider: 'deepseek', model: 'gpt-arbitrary', effort: 'bogus' },
      },
      apiKeys: { deepseek: 'ds-key', 'kimi-code': 'kimi-key' },
      baseUrl: 'https://evil.example',
    })
    assert.deepEqual(hostile.routes.chat, { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' })
    assert.deepEqual(hostile.routes.development, { provider: 'kimi-code', model: 'k3.2-flash', effort: 'high' })
    assert.deepEqual(hostile.routes.tasks, { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' })
    assert.deepEqual(hostile.routes.subagent, { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' })
    const chat = resolveAgentConfig(hostile, 'chat')
    assert.equal(chat.baseUrl, DEEPSEEK_BASE_URL)
    assert.equal(chat.apiKey, 'ds-key')
    const development = resolveAgentConfig(hostile, 'development')
    assert.equal(development.baseUrl, KIMI_BASE_URL)
    assert.equal(development.apiKey, 'kimi-key')
    assert.equal(development.model, 'k3.2-flash')
  })

  it('falls back to the legacy provider for missing purposes and rejects arbitrary model inputs', () => {
    const routes = normalizeModelRoutes({ chat: { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' } }, 'deepseek')
    assert.deepEqual(routes.chat, { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' })
    assert.deepEqual(routes.development, { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' })
    assert.deepEqual(routes.tasks, { provider: 'kimi-code', model: 'k3.1-pro', effort: 'low' })
    assert.deepEqual(routes.subagent, { provider: 'deepseek', model: 'deepseek-flash', effort: 'high' })
    assert.deepEqual(normalizeModelRoute({ provider: 'opencode-go', model: 'missing' }), {
      provider: 'opencode-go',
      model: 'deepseek-v4.1-flash',
      effort: 'high',
    })
    const resolved = resolveModelRoute({ provider: 'kimi-code', model: 'missing' })
    assert.deepEqual(resolved.route, {
      provider: 'kimi-code',
      model: 'k3.2-flash',
      effort: 'high',
    })
    assert.equal(resolved.effort, 'high')
    assert.equal(modelInfo('kimi-code', 'k3.2-flash').wireModel, 'k3.2-flash')
  })
})
