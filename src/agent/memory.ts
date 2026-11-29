import { generalStore } from '../native/craft'
import { messageText, sliceFileLines } from './context'
import type { ModelMessage } from './context'

interface MemoryEntry {
  line: number
  role: string
  text: string
  terms: string[]
}

/** System ICU word segmentation, with a regex fallback for older WebViews. */
const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : undefined

/** Shared indexing/query tokenizer: system ICU words, or Unicode word runs on older WebViews. */
function memoryTerms(input: string): string[] {
  const normalized = input.normalize('NFKC').toLocaleLowerCase()
  const tokens = wordSegmenter
    ? [...wordSegmenter.segment(normalized)].filter((part) => part.isWordLike).map((part) => part.segment)
    : normalized.match(/[\p{L}\p{N}_]+/gu) ?? []
  return [...new Set(tokens)].filter(Boolean)
}

function entriesOf(jsonl: string): MemoryEntry[] {
  return jsonl.split('\n').flatMap((line, index) => {
    if (!line.trim()) return []
    const message = JSON.parse(line) as ModelMessage
    const calls = message.role === 'assistant'
      ? message.tool_calls?.map((call) => `${call.function.name}(${call.function.arguments})`).join('\n') ?? ''
      : ''
    const text = [messageText(message), calls].filter(Boolean).join('\n')
    return text ? [{ line: index + 1, role: message.role, text, terms: memoryTerms(text) }] : []
  })
}

/** Backfill old archives transactionally; memory_files in SQLite is the rebuild checkpoint. */
async function ensureIndex(): Promise<void> {
  const [archives, indexed] = await Promise.all([generalStore.listContextArchives(), generalStore.listMemoryFiles()])
  const done = new Set(indexed)
  for (const file of archives) {
    if (done.has(file)) continue
    await generalStore.indexMemory(file, entriesOf(await generalStore.readContextArchive(file)))
  }
}

/** The assistant alone owns long-term memory; raw JSONL remains the source of truth. */
export async function archiveMemory(jsonl: string): Promise<void> {
  await generalStore.archiveModelContext(jsonl)
  await ensureIndex()
}

function snippet(text: string, terms: string[]): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  const lower = compact.toLocaleLowerCase()
  const positions = terms.map((term) => lower.indexOf(term)).filter((position) => position >= 0)
  const hit = positions.length ? Math.min(...positions) : 0
  const start = Math.max(0, hit - 100)
  return `${start ? '…' : ''}${compact.slice(start, start + 360)}${start + 360 < compact.length ? '…' : ''}`
}

/** SQLite FTS4 performs OR recall; native matchinfo computes BM25 and keeps only the best hits. */
export async function searchMemory(query: string) {
  const terms = memoryTerms(query)
  if (!terms.length) return []
  await ensureIndex()
  const results = await generalStore.searchMemory(terms, 8)
  return results.map(({ file, line, role, text, score }) => file.startsWith('note:')
    ? { kind: 'note' as const, id: file.slice(5), text, score }
    : { kind: 'archive' as const, file, line, role, score, snippet: snippet(text, terms) })
}

/** Explicit memories are independent editable documents, never synthetic chat archives. */
export async function writeMemory(text: string, id?: string) {
  return generalStore.writeMemory(text, memoryTerms(text), id)
}

export async function listMemory() {
  return { notes: await generalStore.listMemoryNotes() }
}

export async function removeMemory(id: string) {
  return { ok: await generalStore.removeMemory(id) }
}

/** Read lossless source around a hit: offset=max(1, hit.line-3), limit≈12. */
export async function readMemory(file: string, offset?: number, limit?: number) {
  return { file, ...sliceFileLines(await generalStore.readContextArchive(file), offset, limit ?? 40) }
}
