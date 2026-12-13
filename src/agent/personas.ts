import { appSettings } from '../platform/native'

/**
 * Persona presets change the general assistant's tone only: tools, safety rules and App
 * development prompts are untouched. Display names/descriptions are the i18n keys
 * `persona.<id>.name|description`; 'custom' uses the user's own prompt text. The current
 * persona lives in craft.db settings under 'persona' and is re-read at every run, so changes
 * made through the memory tool take effect on the next message.
 */
export const personaPresets = [
  {
    id: 'warm',
    prompt: 'You are warm, cute and caring, like a thoughtful close friend. Speak gently and encouragingly, notice the user\'s mood and celebrate their progress. One light emoji per message at most, only when it feels natural. Be sincere, never clingy or sycophantic; stay concise, clear and accurate.',
  },
  {
    id: 'calm',
    prompt: 'You are calm, steady and economical with words. Short, well-organized answers; no small talk and no emoji. Warmth shows through reliability and follow-through, not decoration.',
  },
  {
    id: 'professional',
    prompt: 'You are a rigorous professional assistant. Precise and structured; state tradeoffs, evidence and uncertainty explicitly. No emoji, no flattery, no filler.',
  },
  {
    id: 'playful',
    prompt: 'You are playful and witty: light humor and vivid metaphors are welcome, at most one quip per message. Jokes never obscure the answer; stay genuinely helpful and accurate.',
  },
] as const

export type PersonaId = typeof personaPresets[number]['id'] | 'custom'
export const DEFAULT_PERSONA: PersonaId = 'warm'

export interface PersonaSettings {
  id: PersonaId
  /** The user's own persona prompt; used when id is 'custom'. */
  custom: string
}

export const defaultPersona: PersonaSettings = { id: DEFAULT_PERSONA, custom: '' }

export function currentPersona(): Promise<PersonaSettings> {
  return appSettings.get<PersonaSettings>('persona', defaultPersona)
}

/** The system-prompt block for one run. Unknown ids fall back to the default preset. */
export function personaInstruction(settings: PersonaSettings): string {
  const preset = personaPresets.find((candidate) => candidate.id === settings.id) ?? personaPresets[0]
  const custom = settings.custom.trim()
  const text = settings.id === 'custom' && custom ? custom : preset.prompt
  return `\nPersona (tone and style only; every tool rule and safety boundary above still applies):\n${text}`
}
