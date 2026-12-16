import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asStreamNetworkError, NetworkError, withNetworkRetry } from './network.ts'

test('retries the vivo BodyStreamBuffer abort as a transport failure', { timeout: 10_000 }, async () => {
  let attempts = 0
  let retries = 0
  const answer = await withNetworkRetry(async () => {
    attempts += 1
    if (attempts === 1) {
      const error = asStreamNetworkError(new Error('BodyStreamBuffer was aborted'))
      assert.ok(error instanceof NetworkError)
      throw error
    }
    return 'done'
  }, { onRetry: () => { retries += 1 } })

  assert.equal(answer, 'done')
  assert.equal(attempts, 2)
  assert.equal(retries, 1)
})

test('does not retry an ordinary provider or parse error', async () => {
  let attempts = 0
  const providerError = new Error('Provider rejected the request')
  await assert.rejects(withNetworkRetry(async () => {
    attempts += 1
    throw asStreamNetworkError(providerError) ?? providerError
  }), /Provider rejected/)
  assert.equal(attempts, 1)
})
