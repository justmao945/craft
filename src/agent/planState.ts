import type { TodoItem } from '../shared/types'

/** Releases an active marker left by a stopped or destroyed run; the plan itself survives. */
export function settleTodoItems(items: TodoItem[]): TodoItem[] {
  let changed = false
  const settled = items.map((item): TodoItem => {
    if (item.status !== 'in_progress') return item
    changed = true
    return { ...item, status: 'pending' }
  })
  return changed ? settled : items
}

/** A plan whose every step completed belongs to the previous request: starting another request
 *  archives it so the Development App and the model do not mistake old progress for new work. */
export function beginTodoItems(items: TodoItem[]): TodoItem[] {
  return items.length > 0 && items.every((item) => item.status === 'completed') ? [] : items
}
