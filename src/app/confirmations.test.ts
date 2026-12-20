import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ConfirmationQueue } from './confirmations.ts'
import type { Confirmation } from './confirmations.ts'

function harness() {
  let current: Confirmation | undefined
  let surfaces = 0
  const queue = new ConfirmationQueue<object>({
    current: () => current,
    setCurrent: (value) => { current = value },
    surface: () => { surfaces++ },
  })
  return { queue, get current() { return current }, get surfaces() { return surfaces } }
}

describe('confirmation queue', () => {
  it('shows one card at a time and queues overlapping requests without losing a resolver', async () => {
    const h = harness()
    const a = {}
    const b = {}
    const first = h.queue.request(a, 'Publish A?', 'publish')
    const second = h.queue.request(b, 'Publish B?', 'publish')
    assert.equal(h.current?.action, 'Publish A?')
    assert.equal(h.surfaces, 1)
    assert.equal(h.queue.isWaiting(a), true)
    assert.equal(h.queue.isWaiting(b), true)

    first.then(() => {})
    h.current?.resolve(true)
    assert.equal(await first, true)
    assert.equal(h.current?.action, 'Publish B?')
    assert.equal(h.queue.isWaiting(a), false)
    assert.equal(h.surfaces, 2)

    h.queue.resolveCurrent(false)
    assert.equal(await second, false)
    assert.equal(h.current, undefined)
    assert.equal(h.queue.isWaiting(b), false)
  })

  it('cancelling one session declines only its own requests and advances the head', async () => {
    const h = harness()
    const a = {}
    const b = {}
    const first = h.queue.request(a, 'A?', 'publish')
    const second = h.queue.request(b, 'B?', 'publish')
    h.queue.cancel(a)
    assert.equal(await first, false)
    assert.equal(h.current?.action, 'B?')
    assert.equal(h.queue.isWaiting(b), true)
    h.queue.resolveCurrent(true)
    assert.equal(await second, true)
  })
})
