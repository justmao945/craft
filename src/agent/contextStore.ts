import { generalStore, appStore } from '../platform/native'

/** Restorable working context; tail events are used only by the assistant's event-sourced store. */
export interface ModelContextState {
  jsonl: string
  lastSeq: number
  tail: string[]
}

/** Same compaction/image policy above; only persistence differs between assistant and App work. */
export interface ModelContextStore {
  load(): Promise<ModelContextState>
  save(jsonl: string, lastSeq: number): Promise<void>
}

/** Assistant: lossless SQLite events plus a derived snapshot for fast restore. */
export const assistantContextStore: ModelContextStore = {
  async load(): Promise<ModelContextState> {
    const context = await generalStore.getModelContext()
    return { jsonl: context.snapshot, lastSeq: context.lastSeq, tail: context.tail }
  },
  async save(jsonl: string, lastSeq: number): Promise<void> {
    await generalStore.saveModelContext(lastSeq, jsonl)
  },
}

/** App work: one compacted JSONL working context, with no independent UI conversation. */
export function appContextStore(appId: string): ModelContextStore {
  return {
    async load(): Promise<ModelContextState> {
      return { jsonl: await appStore.getModelContext(appId), lastSeq: 0, tail: [] }
    },
    async save(jsonl: string): Promise<void> {
      await appStore.saveModelContext(appId, jsonl)
    },
  }
}
