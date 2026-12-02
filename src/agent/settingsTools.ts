import { detectLanguage, translate } from '../i18n'
import type { MessageKey } from '../i18n'
import { appSettings } from '../native'
import { currentPersona, personaPresets } from '../personas'
import type { PersonaId, PersonaSettings } from '../personas'
import type { ToolArguments } from './tools'
import { optionalString, stringArgument } from './tools'

/** The assistant reads and changes its own persona; the same store backs the settings page. */
export async function executeSettingsTool(args: ToolArguments): Promise<unknown> {
  const language = detectLanguage()
  const name = (id: PersonaId) => translate(language, `persona.${id}.name` as MessageKey)
  switch (stringArgument(args, 'action')) {
    case 'get': {
      const current = await currentPersona()
      return {
        presets: [...personaPresets.map((preset) => ({ id: preset.id as string, name: name(preset.id) })), { id: 'custom', name: name('custom') }],
        current,
      }
    }
    case 'set': {
      const id = optionalString(args, 'persona') as PersonaId | undefined
      if (!id) throw new Error('persona is required: a preset id or custom')
      if (id !== 'custom' && !personaPresets.some((preset) => preset.id === id)) throw new Error(`Unknown persona: ${id}`)
      const previous = await currentPersona()
      const next: PersonaSettings = { id, custom: (optionalString(args, 'customPersona') ?? previous.custom).trim() }
      if (next.id === 'custom' && !next.custom) throw new Error('customPersona is required for a custom persona')
      await appSettings.set('persona', next)
      return { ok: true, current: next, name: name(next.id), applied: 'next message' }
    }
    default:
      throw new Error('Unknown settings action')
  }
}
