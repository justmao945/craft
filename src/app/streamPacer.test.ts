import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { StreamPacer } from './streamPacer.ts'
import type { StreamScheduler } from './streamPacer.ts'

function fakeScheduler() {
  let now = 0
  let callback: (() => void) | undefined
  let nextId = 1
  const scheduler: StreamScheduler = {
    frame: (next) => {
      callback = next
      return nextId++
    },
    cancel: () => { callback = undefined },
    now: () => now,
  }
  return {
    scheduler,
    at(time: number) { now = time },
    get pending() { return callback !== undefined },
    frame() {
      const next = callback
      callback = undefined
      next?.()
    },
  }
}

describe('stream display pacing', () => {
  it('publishes rapidly changing live text at most once per interval with the latest value', () => {
    const clock = fakeScheduler()
    let text = ''
    const emitted: string[] = []
    const pacer = new StreamPacer(() => emitted.push(text), 80, clock.scheduler)

    text = 'a'
    pacer.request()
    assert.deepEqual(emitted, [])
    clock.at(16)
    clock.frame()
    // First update of a reply renders on the next frame.
    assert.deepEqual(emitted, ['a'])

    text = 'ab'
    pacer.request()
    clock.at(32)
    clock.frame()
    assert.deepEqual(emitted, ['a'])
    assert.equal(clock.pending, true)

    text = 'abc'
    pacer.request()
    assert.equal(clock.pending, true, 'requests during a pending frame do not schedule duplicates')
    clock.at(64)
    clock.frame()
    assert.deepEqual(emitted, ['a'])
    clock.at(96)
    clock.frame()
    assert.deepEqual(emitted, ['a', 'abc'])
    assert.equal(clock.pending, false, 'pacing stops once caught up')
  })

  it('cancels a pending publish on reset and makes the next reply immediate', () => {
    const clock = fakeScheduler()
    let emits = 0
    const pacer = new StreamPacer(() => { emits++ }, 80, clock.scheduler)
    pacer.request()
    clock.at(16)
    clock.frame()
    assert.equal(emits, 1)

    pacer.request()
    assert.equal(clock.pending, true)
    pacer.reset()
    assert.equal(clock.pending, false)
    pacer.request()
    clock.at(32)
    clock.frame()
    assert.equal(emits, 2)
  })
})
