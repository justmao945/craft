import { bridge } from '../platform/native'
import type { TodoItem } from '../shared/types'

export const GENERAL_PLAN_KEY = '__general__'
export const NEW_APP_PLAN_KEY = '__new__'

type TodoInput = { id?: unknown; content?: unknown; status?: unknown }

/** A whole-plan replacement: at most 100 bounded steps and one active step. Empty clears the plan. */
export function todoItems(value: unknown): TodoItem[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error('items must be an array of at most 100 steps')
  const ids = new Set<string>()
  let active = 0
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('each todo item must be an object')
    const item = entry as TodoInput
    const content = typeof item.content === 'string' ? item.content.trim() : ''
    if (!content || content.length > 500) throw new Error('todo content must contain 1–500 characters')
    const status = item.status ?? 'pending'
    if (status !== 'pending' && status !== 'in_progress' && status !== 'completed') throw new Error('invalid todo status')
    if (status === 'in_progress' && ++active > 1) throw new Error('at most one todo item may be in_progress')
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID()
    if (id.length > 100 || ids.has(id)) throw new Error('todo ids must be unique and at most 100 characters')
    ids.add(id)
    return { id, content, status }
  })
}

export async function readTodo(key: string): Promise<TodoItem[]> {
  return (await bridge.store.readTodo({ key })).items
}

export async function writeTodo(key: string, items: TodoItem[]): Promise<TodoItem[]> {
  return (await bridge.store.writeTodo({ key, items })).items
}

/** Compact system-prompt form; the plan itself stays outside model messages and compaction. */
export function todoPrompt(items: TodoItem[]): string | undefined {
  if (!items.length) return undefined
  const completed = items.filter((item) => item.status === 'completed').length
  return `${completed}/${items.length} completed\n${items.map((item) => `- [${item.status}] ${item.content}`).join('\n')}`
}
