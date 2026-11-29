import { generalStore } from '../native/craft'
import { messageText } from './context'
import type { ModelMessage } from './context'

/** System ICU word segmentation, with a regex fallback for older WebViews. */
const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : undefined

/** Shared indexing/query tokenizer: system ICU words, or Unicode word runs on older WebViews. */
export function memoryTerms(input: string): string[] {
  const normalized = input.normalize('NFKC').toLocaleLowerCase()
  const tokens = wordSegmenter
    ? [...wordSegmenter.segment(normalized)].filter((part) => part.isWordLike).map((part) => part.segment)
    : normalized.match(/[\p{L}\p{N}_]+/gu) ?? []
  return [...new Set(tokens)].filter(Boolean)
}

/** Searchable text of a model event; Gift events are never passed here for long-term indexing. */
export function memoryForModels(models: ModelMessage[]): { role: string; text: string; terms: string[] } | undefined {
  const meaningful = models.filter((message) => message.role !== 'latest_reminder')
  const text = meaningful.flatMap((message) => {
    const content = messageText(message)
    const calls = message.role === 'assistant'
      ? message.tool_calls?.map((call) => `${call.function.name}(${call.function.arguments})`).join('\n') ?? ''
      : ''
    return [[content, calls].filter(Boolean).join('\n')]
  }).filter(Boolean).join('\n')
  if (!text) return undefined
  return { role: meaningful[0]?.role ?? 'event', text, terms: memoryTerms(text) }
}

/** SQLite FTS4 performs OR recall; native matchinfo computes BM25 and keeps only the best hits. */
export async function searchMemory(query: string) {
  const terms = memoryTerms(query)
  if (!terms.length) return []
  const results = await generalStore.searchMemory(terms, 8)
  return results.map((result) => result.kind === 'note' ? result : {
    ...result,
    snippet: snippet(result.text, terms),
  })
}

function snippet(text: string, terms: string[]): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  const lower = compact.toLocaleLowerCase()
  const positions = terms.map((term) => lower.indexOf(term)).filter((position) => position >= 0)
  const hit = positions.length ? Math.min(...positions) : 0
  const start = Math.max(0, hit - 100)
  return `${start ? '…' : ''}${compact.slice(start, start + 360)}${start + 360 < compact.length ? '…' : ''}`
}

/** Read raw event payloads around a hit. Notes already return their full text from search. */
export async function readMemory(seq: number, limit = 12) {
  const events = await generalStore.readMemory(seq, limit)
  return { events: events.map((event) => ({ ...event, model: event.model ? JSON.parse(event.model) as unknown : undefined })) }
}

/** Explicit memories are independent editable documents in the same assistant database. */
export async function writeMemory(text: string, id?: string) {
  return generalStore.writeMemory(text, memoryTerms(text), id)
}

export async function listMemory() {
  return { notes: await generalStore.listMemoryNotes() }
}

export async function removeMemory(id: string) {
  return { ok: await generalStore.removeMemory(id) }
}
