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

test('clears the retry status once a retried stream connects, before it finishes', { timeout: 10_000 }, async () => {
  let attempts = 0
  const events: string[] = []
  const { promise: connectedSignal, resolve: markConnected } = Promise.withResolvers<void>()
  const { promise: streamEnd, resolve: endStream } = Promise.withResolvers<string>()
  const answer = withNetworkRetry(async (connected) => {
    attempts += 1
    if (attempts === 1) throw new NetworkError('connection reset')
    connected()
    markConnected()
    return streamEnd
  }, {
    onRetry: () => events.push('retry'),
    onRetryEnd: () => events.push('retry-end'),
  })

  await connectedSignal
  // The stream is still open, yet the step is no longer waiting on the network retry.
  assert.deepEqual(events, ['retry', 'retry-end'])
  endStream('done')
  assert.equal(await answer, 'done')
  assert.deepEqual(events, ['retry', 'retry-end'])
})
