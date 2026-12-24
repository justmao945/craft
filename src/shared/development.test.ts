import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { developmentModelFromConfig } from './development.ts'

describe('development model metadata', () => {
  it('resolves provider and model display names and windows from the allowlist catalog', () => {
    assert.deepEqual(developmentModelFromConfig({ provider: 'opencode-go', model: 'deepseek-v4.1-flash' }), {
      provider: 'opencode-go',
      providerName: 'OpenCode Go',
      model: 'deepseek-v4.1-flash',
      modelName: 'DeepSeek V4.1 Flash',
      contextWindow: 1_000_000,
    })
    assert.deepEqual(developmentModelFromConfig({ provider: 'kimi-code', model: 'k3.2-flash' }), {
      provider: 'kimi-code',
      providerName: 'Kimi Code',
      model: 'k3.2-flash',
      modelName: 'Kimi K3.2 Flash',
      contextWindow: 1_048_576,
    })
  })

  it('falls back to the catalog instead of trusting arbitrary routes and never includes credentials', () => {
    const fallback = developmentModelFromConfig({ provider: 'https://evil.invalid', model: 'unknown', contextWindow: -1 })
    assert.equal(fallback.provider, 'deepseek')
    assert.equal(fallback.model, 'deepseek-flash')
    assert.equal(fallback.contextWindow, 1_000_000)
    assert.equal('apiKey' in fallback, false)
    const configured = developmentModelFromConfig({ provider: 'deepseek', model: 'deepseek-flash', contextWindow: 200_000 })
    assert.equal(configured.contextWindow, 200_000)
  })
})
