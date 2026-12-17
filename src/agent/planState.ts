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
