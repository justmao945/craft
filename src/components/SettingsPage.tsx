import type { FormEvent } from 'react'
import { Check, ChevronDown, ShieldCheck } from 'lucide-react'
import { PageBack, PageHeader } from './PageHeader'
import type { Translator } from '../i18n'
import { DEEPSEEK_MODEL } from '../native'
import type { AgentConfig } from '../types'
import type { PersonaSettings } from '../personas'

/** Model settings plus the assistant persona; saving applies both. */
export function SettingsPage({ config, onConfig, persona, onPersona, onSave, onBack, t }: {
  config: AgentConfig
  onConfig: (config: AgentConfig) => void
  persona: PersonaSettings
  onPersona: (persona: PersonaSettings) => void
  onSave: (event: FormEvent) => void
  onBack: () => void
  t: Translator
}) {
  return <main className="screen settings-page">
    <PageHeader title={t('settings.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="settings-page-content">
      <form className="settings-form" onSubmit={onSave}>
        <section className="settings-group" aria-label={t('settings.service')}>
          <p className="settings-group-title">{t('settings.service')}</p>
          <div className="settings-card">
            <div className="settings-fields">
              <label className="settings-field"><span>API Key</span><div className="field"><input type="password" autoComplete="off" placeholder="sk-…" value={config.apiKey} onChange={(event) => onConfig({ ...config, apiKey: event.target.value })} /></div></label>
              <p className="security-note"><ShieldCheck size={16} />{t('settings.keyNote')}</p>
              <label className="settings-field model-setting"><span>{t('settings.model')}</span>
                <div className="model-select-wrap"><select className="model-select" defaultValue={DEEPSEEK_MODEL}><option value={DEEPSEEK_MODEL}>{DEEPSEEK_MODEL}</option></select><ChevronDown size={18} /></div>
                <small className="model-context">{t('settings.contextWindowShort')}</small>
              </label>
            </div>
          </div>
        </section>
        <section className="settings-group" aria-label={t('settings.generation')}>
          <p className="settings-group-title">{t('settings.generation')}</p>
          <div className="settings-card reasoning-setting">
            <div><strong>{t('settings.effort')}</strong><small>{t('settings.effortHint')}</small></div>
            <div className="effort-options" role="group" aria-label={t('settings.effort')}>
              {(['none', 'low', 'high', 'max'] as const).map((option) => <button key={option} type="button" className={config.reasoningEffort === option ? 'active' : ''} aria-pressed={config.reasoningEffort === option} onClick={() => onConfig({ ...config, reasoningEffort: option })}>{t(`effort.${option}`)}</button>)}
            </div>
          </div>
        </section>
        <section className="settings-group" aria-label={t('settings.persona')}>
          <p className="settings-group-title">{t('settings.persona')}</p>
          <div className="settings-card">
            <div className="settings-fields">
              <div className="persona-options" role="group" aria-label={t('settings.persona')}>
                {(['warm', 'calm', 'professional', 'playful', 'custom'] as const).map((id) => <button key={id} type="button"
                  className={`persona-option ${persona.id === id ? 'active' : ''}`} aria-pressed={persona.id === id}
                  onClick={() => onPersona({ ...persona, id })}>
                  <strong>{t(`persona.${id}.name`)}</strong><small>{t(`persona.${id}.description`)}</small>
                </button>)}
              </div>
              {persona.id === 'custom' && <label className="settings-field"><span>{t('settings.personaCustom')}</span>
                <div className="field"><textarea className="persona-custom" rows={3} value={persona.custom}
                  onChange={(event) => onPersona({ ...persona, custom: event.target.value })} /></div>
              </label>}
              <p className="persona-hint">{t('settings.personaHint')}</p>
            </div>
          </div>
        </section>
        <button className="save-button" type="submit">{t('settings.save')}<Check size={18} /></button>
      </form>
    </div>
  </main>
}
