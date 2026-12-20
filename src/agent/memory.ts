import { detectLanguage, translate } from '../shared/i18n'
import type { MessageKey } from '../shared/i18n'
import { appSettings, generalStore } from '../platform/native'
import { currentPersona, personaPresets } from './personas'
import type { PersonaId, PersonaSettings } from './personas'
import { capText } from './toolOutput'
import { dialogueBlocks } from './context'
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

/** Index user requests and visible assistant replies; tools, reasoning and reminders are transient. */
export function memoryForModels(models: ModelMessage[]): { role: string; text: string; terms: string[] } | undefined {
  const dialogue = models.filter((message) => message.role === 'user' || message.role === 'assistant')
  const text = dialogueBlocks(dialogue).join('\n')
  if (!text) return undefined
  return { role: dialogue[0]?.role ?? 'event', text, terms: memoryTerms(text) }
}

/** SQLite FTS4 performs OR recall; native matchinfo computes BM25 and keeps only the best hits. */
export async function searchMemory(query: string) {
  const terms = memoryTerms(query)
  if (!terms.length) return []
  const results = await generalStore.searchMemory(terms, 8)
  return results.map((result) => result.kind === 'note'
    ? { ...result, text: capText(result.text, 1200) }
    : {
      kind: result.kind,
      id: result.id,
      ...(result.seq !== undefined ? { seq: result.seq } : {}),
      role: result.role,
      snippet: snippet(result.text, terms),
      score: result.score,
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

const personaName = (id: PersonaId) => translate(detectLanguage(), `persona.${id}.name` as MessageKey)

/** Reads a durable key. General keys are namespaced; persona shares the runtime's setting. */
export async function readMemoryKey(key: string) {
  if (key === 'persona') {
    return {
      key,
      value: await currentPersona(),
      presets: [
        ...personaPresets.map((preset) => ({
          id: preset.id as string,
          name: personaName(preset.id),
          description: translate(detectLanguage(), `persona.${preset.id}.description` as MessageKey),
        })),
        { id: 'custom', name: personaName('custom'), description: translate(detectLanguage(), 'persona.custom.description') },
      ],
    }
  }
  return { key, value: await appSettings.get(`memory.${key}`, null) }
}

async function setPersona(idValue: string | undefined, customPersona?: string) {
  const id = idValue as PersonaId | undefined
  if (!id) throw new Error('persona value requires an id: a preset id or custom')
  if (id !== 'custom' && !personaPresets.some((preset) => preset.id === id)) throw new Error(`Unknown persona: ${id}`)
  const previous = await currentPersona()
  const next: PersonaSettings = { id, custom: (customPersona ?? previous.custom).trim() }
  if (next.id === 'custom' && !next.custom) throw new Error('persona custom text is required for a custom persona')
  await appSettings.set('persona', next)
  return { ok: true, value: next, name: personaName(next.id), applied: 'next message' }
}

/** Writes any JSON value under a durable key; the persona key validates its known shape. */
export async function writeMemoryKey(key: string, value: unknown) {
  if (value === undefined) throw new Error('value is required when writing a memory key')
  if (key !== 'persona') {
    await appSettings.set(`memory.${key}`, value)
    return { ok: true, key, value }
  }
  if (typeof value !== 'object' || value === null) throw new Error('persona value must be an object with id and custom')
  const persona = value as Record<string, unknown>
  if (persona.custom !== undefined && typeof persona.custom !== 'string') throw new Error('persona custom must be a string')
  return { key, ...await setPersona(typeof persona.id === 'string' ? persona.id : undefined, persona.custom as string | undefined) }
}
