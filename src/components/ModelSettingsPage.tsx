import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, ChevronDown, ShieldCheck } from 'lucide-react'
import { PageBack, PageHeader } from './PageHeader'
import type { Translator } from '../i18n'
import { DEEPSEEK_MODEL } from '../native'
import { fetchBalance } from '../agent/modelClient'
import type { ModelBalance } from '../agent/modelClient'
import type { AgentConfig } from '../types'

/** The currency sign of a provider balance, or its code when the sign is unknown. */
const money = (balance: ModelBalance) => `${balance.currency === 'CNY' ? '¥' : balance.currency === 'USD' ? '$' : `${balance.currency} `}${balance.total}`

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
  return <main className="screen settings-page">
    <PageHeader title={t('settings.modelTitle')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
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
            <div className="settings-balance">
              <span>{t('settings.balance')}</span>
              {balanceFailed
                ? <small>{t('settings.balanceError')}</small>
                : balance
                  ? <span className="settings-balance-value"><strong>{money(balance)}</strong>{!balance.available && <small>{t('settings.balanceUnavailable')}</small>}</span>
                  : <small>{opened.apiKey ? t('settings.balanceLoading') : '—'}</small>}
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
        <button className="save-button" type="submit">{t('settings.save')}<Check size={18} /></button>
      </form>
    </div>
  </main>
}
