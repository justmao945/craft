import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, ChevronDown, ShieldCheck } from 'lucide-react'
import { PageBack, PageHeader } from './PageHeader'
import type { Translator } from '../i18n'
import { COMPACTION_PERCENT, DEEPSEEK_CONTEXT_WINDOW, DEEPSEEK_MODEL } from '../native'
import { fetchBalance } from '../agent/modelClient'
import type { ModelBalance } from '../agent/modelClient'
import type { AgentConfig } from '../types'
import './drawerPages.css'

/** The currency sign of a provider balance, or its code when the sign is unknown. */
const money = (balance: ModelBalance) => `${balance.currency === 'CNY' ? '¥' : balance.currency === 'USD' ? '$' : `${balance.currency} `}${balance.total}`
/** The provider ships one model; the sheet is where a second one would join it. */
const MODELS = [DEEPSEEK_MODEL]

/** Compact token counts for the compaction hint: 300k, 1M. */
function tokenLabel(count: number): string {
  if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`
  return count >= 1000 ? `${Math.round(count / 1000)}k` : String(count)
}

/** Model connection and generation settings, with the saved key's account balance. */
export function ModelSettingsPage({ config, onConfig, onSave, onBack, t }: {
  config: AgentConfig
  onConfig: (config: AgentConfig) => void
  onSave: (event: FormEvent) => void
  onBack: () => void
  t: Translator
}) {
  // The balance belongs to the saved key: read it once per visit, not on every keystroke.
  const [opened] = useState(config)
  const [balance, setBalance] = useState<ModelBalance>()
  const [balanceFailed, setBalanceFailed] = useState(false)
  useEffect(() => {
    if (!opened.apiKey) return
    let cancelled = false
    void fetchBalance(opened).then(
      (value) => { if (!cancelled) setBalance(value) },
      () => { if (!cancelled) setBalanceFailed(true) },
    )
    return () => { cancelled = true }
  }, [opened])
  // The trigger is edited as a draft and normalized on blur; valid keystrokes apply at once.
  const [thresholdDraft, setThresholdDraft] = useState(String(config.compactionPercent ?? COMPACTION_PERCENT))
  const commitThreshold = () => {
    const parsed = Number(thresholdDraft)
    const value = Number.isFinite(parsed) ? Math.min(100, Math.max(1, Math.round(parsed))) : (config.compactionPercent ?? COMPACTION_PERCENT)
    setThresholdDraft(String(value))
    if (value !== config.compactionPercent) onConfig({ ...config, compactionPercent: value })
  }
  const windowTokens = config.contextWindow && config.contextWindow > 0 ? config.contextWindow : DEEPSEEK_CONTEXT_WINDOW
  const triggerTokens = Math.round(windowTokens * (config.compactionPercent ?? COMPACTION_PERCENT) / 100)
  // The model choice opens as a sheet, not the system select popup; Escape closes it.
  const [pickerOpen, setPickerOpen] = useState(false)
  useEffect(() => {
    if (!pickerOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [pickerOpen])
  return <main className="screen settings-page">
    <PageHeader title={t('settings.modelTitle')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="settings-page-content">
      <form className="settings-form" onSubmit={onSave}>
        <section className="settings-group" aria-label={t('settings.service')}>
          <div className="settings-group-row">
            <p className="settings-group-title">{t('settings.service')}</p>
            {opened.apiKey && <span className="settings-group-meta">
              {t('settings.balance')}{' '}
              {balanceFailed
                ? t('settings.balanceFailed')
                : balance
                  ? <><strong>{money(balance)}</strong>{!balance.available && <> · {t('settings.balanceUnavailable')}</>}</>
                  : t('settings.balanceLoading')}
            </span>}
          </div>
          <div className="settings-card">
            <div className="settings-fields">
              <label className="settings-field"><span>API Key</span><div className="field"><input type="password" autoComplete="off" placeholder="sk-…" value={config.apiKey} onChange={(event) => onConfig({ ...config, apiKey: event.target.value })} /></div></label>
              <p className="security-note"><ShieldCheck size={16} />{t('settings.keyNote')}</p>
              <div className="settings-field model-setting"><span>{t('settings.model')}</span>
                <button type="button" className="model-picker-trigger" aria-haspopup="dialog" aria-expanded={pickerOpen} onClick={() => setPickerOpen(true)}>
                  <span>{`${config.model} · ${t('settings.contextWindowShort')}`}</span>
                  <ChevronDown size={18} />
                </button>
              </div>
            </div>
          </div>
        </section>
        <section className="settings-group" aria-label={t('settings.generation')}>
          <p className="settings-group-title">{t('settings.generation')}</p>
          <div className="settings-card generation-settings">
            <div className="reasoning-setting">
              <div><strong>{t('settings.effort')}</strong><small>{t('settings.effortHint')}</small></div>
              <div className="effort-options" role="group" aria-label={t('settings.effort')}>
                {(['none', 'low', 'high', 'max'] as const).map((option) => <button key={option} type="button" className={config.reasoningEffort === option ? 'active' : ''} aria-pressed={config.reasoningEffort === option} onClick={() => onConfig({ ...config, reasoningEffort: option })}>{t(`effort.${option}`)}</button>)}
              </div>
            </div>
            <div className="compaction-setting">
              <div><strong>{t('settings.compaction')}</strong><small>{t('settings.compactionHint', { tokens: tokenLabel(triggerTokens) })}</small></div>
              <label className="compaction-input">
                <input type="number" inputMode="numeric" min={1} max={100} aria-label={t('settings.compaction')} value={thresholdDraft}
                  onChange={(event) => {
                    setThresholdDraft(event.target.value)
                    const value = Number(event.target.value)
                    if (Number.isInteger(value) && value >= 1 && value <= 100) onConfig({ ...config, compactionPercent: value })
                  }}
                  onBlur={commitThreshold}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    commitThreshold()
                    event.currentTarget.blur()
                  }} />
                <span>%</span>
              </label>
            </div>
          </div>
        </section>
        <button className="save-button" type="submit">{t('settings.save')}<Check size={18} /></button>
      </form>
    </div>
    {pickerOpen && <div className="model-sheet-layer">
      <div className="model-sheet-backdrop" onClick={() => setPickerOpen(false)} />
      <div className="model-sheet" role="dialog" aria-modal="true" aria-label={t('settings.model')}>
        <p className="model-sheet-title">{t('settings.model')}</p>
        <div role="listbox" aria-label={t('settings.model')}>
          {MODELS.map((model) => <button key={model} type="button" role="option" aria-selected={config.model === model} className="model-sheet-option"
            onClick={() => { onConfig({ ...config, model }); setPickerOpen(false) }}>
            <span><strong>{model}</strong><small>{t('settings.contextWindowShort')}</small></span>
            {config.model === model && <Check size={18} />}
          </button>)}
        </div>
      </div>
    </div>}
  </main>
}
