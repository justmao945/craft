import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { workspaceHash } from './workspaceHash.ts'

describe('workspace hash', () => {
  it('ignores file insertion order and changes with content or paths', async () => {
    const a = await workspaceHash({ 'b.tsx': 'two', 'a.tsx': 'one' })
    const reordered = await workspaceHash({ 'a.tsx': 'one', 'b.tsx': 'two' })
    const edited = await workspaceHash({ 'a.tsx': 'one!', 'b.tsx': 'two' })
    const renamed = await workspaceHash({ 'a.tsx': 'one', 'c.tsx': 'two' })
    assert.equal(a, reordered)
    assert.notEqual(a, edited)
    assert.notEqual(a, renamed)
  })
})
