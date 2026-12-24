import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ActivityStatus } from './activityStatus.ts'

const parent = { owner: 'parent', subagent: false } as const
const first = { owner: 'subagent-a', subagent: true } as const
const second = { owner: 'subagent-b', subagent: true } as const

describe('owner-scoped runtime activity', () => {
  it('keeps parallel runtimes retries interleaved without overwriting the active retry', () => {
    const activity = new ActivityStatus()
    activity.apply({ ...parent, kind: 'status', text: 'Agent round 1: reasoning' })
    activity.apply({ ...parent, kind: 'status', text: 'delegate' })
    activity.apply({ ...first, kind: 'status', text: 'Subagent: Agent round 1: reasoning' })
    assert.equal(activity.text, 'Subagent: Agent round 1: reasoning')

    activity.apply({ ...first, kind: 'retry', retryId: 'a-1', text: 'Subagent: Network retry 1/5' })
    // Sibling normal status, stale retryEnd and another retry must not hide or reset A's retry.
    activity.apply({ ...second, kind: 'status', text: 'Subagent: Agent round 1: generating' })
    activity.apply({ ...second, kind: 'retryEnd', retryId: 'b-old' })
    activity.apply({ ...second, kind: 'retry', retryId: 'b-1', text: 'Subagent: Network retry 1/5' })
    assert.equal(activity.text, 'Subagent: Network retry 1/5')

    // A later attempt updates the same retry in place instead of jumping to the other owner.
    activity.apply({ ...first, kind: 'retry', retryId: 'a-1', text: 'Subagent: Network retry 2/5' })
    assert.equal(activity.text, 'Subagent: Network retry 2/5')
    activity.apply({ ...second, kind: 'retryEnd', retryId: 'b-1' })
    assert.equal(activity.text, 'Subagent: Network retry 2/5')

    // A parent retry outranks subagent activity; ending it reveals A's still-active retry.
    activity.apply({ ...parent, kind: 'retry', retryId: 'p-1', text: 'Network retry 1/5' })
    assert.equal(activity.text, 'Network retry 1/5')
    activity.apply({ ...parent, kind: 'retryEnd', retryId: 'p-1' })
    assert.equal(activity.text, 'Subagent: Network retry 2/5')

    // A stale token cannot clear a newer retry from the same owner.
    activity.apply({ ...parent, kind: 'retry', retryId: 'p-2', text: 'Network retry 1/5' })
    activity.apply({ ...parent, kind: 'retryEnd', retryId: 'p-1' })
    assert.equal(activity.text, 'Network retry 1/5')
    activity.apply({ ...parent, kind: 'retryEnd', retryId: 'p-2' })
    assert.equal(activity.text, 'Subagent: Network retry 2/5')
    activity.apply({ ...first, kind: 'retryEnd', retryId: 'a-1' })
    activity.apply({ ...parent, kind: 'status', text: 'Agent round 2: generating' })
    assert.equal(activity.text, 'Agent round 2: generating')
  })

  it('cleans up only the aborted or finished owner and clears everything on parent end', () => {
    const activity = new ActivityStatus()
    activity.apply({ ...parent, kind: 'status', text: 'delegate' })
    activity.apply({ ...first, kind: 'retry', retryId: 'a-1', text: 'Subagent: Network retry 1/5' })
    activity.apply({ ...second, kind: 'retry', retryId: 'b-1', text: 'Subagent: Network retry 1/5' })
    assert.equal(activity.text, 'Subagent: Network retry 1/5')

    // Abort during waitForRetry skips onRetryEnd; the runtime's finally end event still cleans it.
    activity.apply({ ...first, kind: 'end' })
    assert.equal(activity.text, 'Subagent: Network retry 1/5')
    activity.apply({ ...second, kind: 'retryEnd', retryId: 'b-1' })
    assert.equal(activity.text, 'delegate')
    activity.apply({ ...second, kind: 'status', text: 'Subagent: Agent round 1: generating' })
    assert.equal(activity.text, 'Subagent: Agent round 1: generating')
    activity.apply({ ...first, kind: 'retryEnd', retryId: 'a-1' })
    assert.equal(activity.text, 'Subagent: Agent round 1: generating', 'stale cleanup never resurrects a retry')

    activity.apply({ ...parent, kind: 'status', text: 'Agent round 2: reasoning' })
    assert.equal(activity.text, 'Agent round 2: reasoning')
    activity.apply({ ...parent, kind: 'end' })
    assert.equal(activity.text, '', 'parent end removes the run and all subagent entries')
    activity.apply({ ...second, kind: 'end' })
    assert.equal(activity.text, '')
  })
})
