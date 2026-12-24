import { normalizeSubagentConcurrency } from '../shared/providers.ts'
import type { ToolList } from './providers/types'
import { canDelegate, toolDenialReason } from './toolPolicy.ts'
import type { AgentRole } from './toolPolicy.ts'

/** One model tool call, already bound to its execution and optional denial recorder. */
export interface BatchToolCall {
  id: string
  name: string
  /** Runs the authorized call; a rejection becomes `{ ok: false, error }` in the result order. */
  run: () => Promise<unknown>
  /** Records a call the scheduler refused before `run` (unauthorized or stopped). */
  denied?: (message: string) => Promise<unknown> | unknown
}

export interface ToolBatchOptions {
  role: AgentRole
  roundTools: ToolList
  concurrency?: number
  aborted?: () => boolean
  stopMessage?: string
}

export interface ToolBatchResult {
  id: string
  output: unknown
}

const DEFAULT_STOP_MESSAGE = 'Kaiwu Craft was stopped by the user'

async function deny(call: BatchToolCall, message: string): Promise<unknown> {
  if (!call.denied) return { ok: false, error: message }
  try {
    return await call.denied(message)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function invoke(call: BatchToolCall, options: ToolBatchOptions, stopMessage: string): Promise<unknown> {
  if (options.aborted?.()) return deny(call, stopMessage)
  const reason = toolDenialReason(options.role, options.roundTools, call.name)
  if (reason) return deny(call, reason)
  try {
    return await call.run()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function isDelegateCall(call: BatchToolCall, options: ToolBatchOptions): boolean {
  return call.name === 'delegate'
    && canDelegate(options.role)
    && toolDenialReason(options.role, options.roundTools, call.name) === undefined
}

async function runDelegateBatch(
  batch: { call: BatchToolCall; index: number }[],
  options: ToolBatchOptions,
  stopMessage: string,
  results: ToolBatchResult[],
): Promise<void> {
  const limit = normalizeSubagentConcurrency(options.concurrency)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++
      if (index >= batch.length) return
      const item = batch[index]
      results[item.index] = { id: item.call.id, output: await invoke(item.call, options, stopMessage) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, batch.length) }, () => worker()))
}

/**
 * Runs one model round's tool calls. Consecutive authorized delegate calls form a concurrent batch
 * bounded by the configured limit; every other call runs sequentially and waits for earlier
 * delegates first, so parent build/file/preview never races its children. Results always return in
 * the original call order and unauthorized calls are rejected without execution.
 */
export async function runToolBatch(calls: readonly BatchToolCall[], options: ToolBatchOptions): Promise<ToolBatchResult[]> {
  const results = new Array<ToolBatchResult>(calls.length)
  const stopMessage = options.stopMessage ?? DEFAULT_STOP_MESSAGE
  let index = 0
  while (index < calls.length) {
    if (!isDelegateCall(calls[index], options)) {
      results[index] = { id: calls[index].id, output: await invoke(calls[index], options, stopMessage) }
      index += 1
      continue
    }
    const batch: { call: BatchToolCall; index: number }[] = []
    while (index < calls.length && isDelegateCall(calls[index], options)) {
      batch.push({ call: calls[index], index })
      index += 1
    }
    await runDelegateBatch(batch, options, stopMessage, results)
  }
  return results
}
