import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { beginTodoItems, settleTodoItems } from './planState.ts'
import type { TodoItem } from '../shared/types.ts'

describe('development plan recovery', () => {
  it('releases interrupted active steps without discarding the plan', () => {
    const items: TodoItem[] = [
      { id: 'done', content: 'Finished', status: 'completed' },
      { id: 'active', content: 'Interrupted', status: 'in_progress' },
      { id: 'later', content: 'Later', status: 'pending' },
    ]
    assert.deepEqual(settleTodoItems(items), [
      items[0],
      { ...items[1], status: 'pending' },
      items[2],
    ])
  })

  it('keeps an already settled plan unchanged', () => {
    const items: TodoItem[] = [
      { id: 'done', content: 'Finished', status: 'completed' },
      { id: 'next', content: 'Next', status: 'pending' },
    ]
    assert.equal(settleTodoItems(items), items)
    assert.deepEqual(settleTodoItems([]), [])
  })

  it('archives a completed plan when the next request starts', () => {
    const done: TodoItem[] = [
      { id: 'a', content: 'A', status: 'completed' },
      { id: 'b', content: 'B', status: 'completed' },
    ]
    assert.deepEqual(beginTodoItems(done), [])
    const unfinished: TodoItem[] = [done[0], { id: 'c', content: 'C', status: 'pending' }]
    assert.equal(beginTodoItems(unfinished), unfinished)
    const empty: TodoItem[] = []
    assert.equal(beginTodoItems(empty), empty)
  })
})
