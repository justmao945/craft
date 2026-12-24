import type { ModelProvider, ProviderId, SettingsData } from '@craft/sdk'
import {
  LABELS,
  formatResetTime,
  hasKey,
  providerAccountHint,
  providerApplyLabel,
  providerKeyHint,
  providerKeyLabel,
  providerKeyPlaceholder,
  providerUsageEmpty,
  providerUsageLabel,
  providerUsageTitle,
  usageLimitLabel,
  zh,
} from './data'
import type { BalanceState, UsageState } from './data'
import {
  CheckIcon,
  Chevron,
  ExternalIcon,
  EyeIcon,
  LockIcon,
  Notice,
  ProviderMark,
  RefreshIcon,
  SettingsNav,
  StatusPill,
} from './ui'

interface ProvidersPageProps {
  catalog: ModelProvider[]
  data: SettingsData
  catalogFallback: boolean
  settingsFallback: boolean
  onBack: () => void
  onOpen: (provider: ProviderId) => void
}

export function ProvidersPage({ catalog, data, catalogFallback, settingsFallback, onBack, onOpen }: ProvidersPageProps) {
  return <div className="set-root">
    <SettingsNav title={LABELS.providers} onBack={onBack} />
    <div className="set-scroll" key="providers">
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      {settingsFallback && <Notice tone="warning">{LABELS.settingsFallback}</Notice>}
      <p className="set-page-hint">{LABELS.providerHint}</p>
      <div className="set-card set-menu">
        {catalog.map((provider) => {
          const ready = hasKey(data.apiKeys, provider.id)
          const usage = providerUsageLabel(provider.id, data.routes)
          const subtitle = provider.id === 'kimi-code' ? `${LABELS.planKey} · ${usage}` : usage
          return <button
            key={provider.id}
            type="button"
            className="set-row set-provider-row"
            data-testid={`provider-row-${provider.id}`}
            onClick={() => onOpen(provider.id)}
          >
            <ProviderMark provider={provider} />
            <span className="set-row-copy">
              <strong>{provider.name}</strong>
              <small>{subtitle}</small>
            </span>
            <StatusPill ready={ready} />
            <Chevron />
          </button>
        })}
      </div>
      <p className="set-footnote">{zh ? 'API Key 不会用于其他服务' : 'API keys are only used for their own service'}</p>
    </div>
  </div>
}

interface ProviderDetailPageProps {
  provider: ModelProvider
  configured: boolean
  keyInput: string
  keyVisible: boolean
  keyDirty: boolean
  keyError: string
  keySaved: boolean
  balance: BalanceState
  usage: UsageState
  catalogFallback: boolean
  settingsFallback: boolean
  onBack: () => void
  onKeyChange: (value: string) => void
  onToggleVisible: () => void
  onClear: () => void
  onSave: () => void
  onOpenKeyPage: () => void
  onRefreshBalance: () => void
  onRefreshUsage: () => void
}

export function ProviderDetailPage({
  provider,
  configured,
  keyInput,
  keyVisible,
  keyDirty,
  keyError,
  keySaved,
  balance,
  usage,
  catalogFallback,
  settingsFallback,
  onBack,
  onKeyChange,
  onToggleVisible,
  onClear,
  onSave,
  onOpenKeyPage,
  onRefreshBalance,
  onRefreshUsage,
}: ProviderDetailPageProps) {
  const keyLabel = providerKeyLabel(provider)
  const trimmed = keyInput.trim()
  const willClear = keyDirty && trimmed === '' && configured
  const saveDisabled = !keyDirty
  const saveAction = provider.id === 'kimi-code' ? LABELS.savePlanKey : LABELS.saveKey
  const saveLabel = !keyDirty ? (configured ? LABELS.saved : saveAction) : willClear ? LABELS.saveKeyClear : saveAction
  const webNote = provider.capabilities.web === 'deepseek' ? LABELS.webDeepSeek : LABELS.webPublic
  const speechNote = provider.capabilities.speech ? LABELS.speechOn : LABELS.speechOff
  const hasAccount = provider.capabilities.balance || provider.capabilities.usage

  return <div className="set-root">
    <SettingsNav title={provider.name} onBack={onBack} />
    <div className="set-scroll" key={`provider-${provider.id}`}>
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      {settingsFallback && <Notice tone="warning">{LABELS.settingsFallback}</Notice>}
      <section className="set-key-card" data-testid={`provider-detail-${provider.id}`}>
        <div className="set-key-head">
          <div className="set-key-title">
            <strong>{keyLabel}</strong>
            <StatusPill ready={configured} />
          </div>
          <button type="button" className="set-link set-key-link" data-testid="provider-key-link" onClick={onOpenKeyPage}>
            {providerApplyLabel(provider)}
            <ExternalIcon />
          </button>
        </div>
        <div className={`set-key-input${keyError ? ' invalid' : ''}`}>
          <input
            type={keyVisible ? 'text' : 'password'}
            aria-label={keyLabel}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={providerKeyPlaceholder(provider)}
            data-testid="provider-key-input"
            value={keyInput}
            onChange={(event) => onKeyChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !saveDisabled) onSave()
            }}
          />
          {keyInput.length > 0 && <button
            type="button"
            className="set-key-tool"
            aria-label={LABELS.clearInput}
            data-testid="provider-key-clear"
            onClick={onClear}
          ><span className="set-clear-glyph" aria-hidden="true">×</span></button>}
          <button
            type="button"
            className="set-key-tool"
            aria-label={keyVisible ? LABELS.hideKey : LABELS.showKey}
            aria-pressed={keyVisible}
            data-testid="provider-key-toggle"
            onClick={onToggleVisible}
          ><EyeIcon off={keyVisible} /></button>
        </div>
        {willClear
          ? <p className="set-key-hint danger" data-testid="clear-hint">{LABELS.clearSavedHint}</p>
          : <p className="set-key-hint">{providerKeyHint(provider)}</p>}
        {keyError && <div className="set-key-error" role="alert" data-testid="provider-key-error">{keyError}</div>}
        {keySaved && !keyDirty && !keyError && <div className="set-key-feedback" data-testid="provider-key-feedback">
          <CheckIcon /><span>{configured ? LABELS.keySaved : provider.id === 'kimi-code' ? LABELS.planKeyCleared : LABELS.keyCleared}</span>
        </div>}
        <button
          type="button"
          className={`set-save set-key-save${willClear ? ' danger' : ''}`}
          data-testid="provider-key-save"
          disabled={saveDisabled}
          onClick={onSave}
        >{saveLabel}</button>
        <p className="set-security-note">
          <LockIcon />
          <span>{LABELS.keySecurity}</span>
        </p>
      </section>

      {hasAccount && <section className="set-group">
        <p className="set-group-title">{LABELS.account}</p>
        <div className="set-card set-account">
          {provider.capabilities.balance && <div className="set-account-row" data-testid="model-balance">
            <div className="set-account-copy">
              <span>{LABELS.balance}</span>
              {!configured
                ? <small>{LABELS.balanceEmpty}</small>
                : balance.status === 'error'
                  ? <button type="button" className="set-account-retry" onClick={onRefreshBalance}>{LABELS.balanceError}</button>
                  : balance.status === 'ready'
                    ? <small>{balance.value.available ? LABELS.balanceAvailable : LABELS.balanceUnavailable}</small>
                    : <small>{LABELS.balanceLoading}</small>}
            </div>
            {configured && balance.status === 'ready' && <strong className="set-balance-value" data-testid="model-balance-value">
              {balance.value.total}<small>{balance.value.currency}</small>
            </strong>}
            {configured && balance.status !== 'error' && <button
              type="button"
              className="set-refresh-btn"
              aria-label={LABELS.refreshBalance}
              disabled={balance.status === 'loading' || balance.status === 'idle'}
              onClick={onRefreshBalance}
            ><RefreshIcon /></button>}
          </div>}
          {provider.capabilities.usage && <div className={`set-account-usage${provider.capabilities.balance ? '' : ' first'}`} data-testid="model-usage">
            <div className="set-usage-head">
              <span>{providerUsageTitle(provider)}</span>
              {!configured
                ? <small>{providerUsageEmpty(provider)}</small>
                : usage.status === 'error'
                  ? <button type="button" className="set-account-retry" onClick={onRefreshUsage}>{LABELS.usageError}</button>
                  : usage.status === 'ready'
                    ? <button type="button" className="set-refresh-btn" aria-label={LABELS.refreshUsage} onClick={onRefreshUsage}><RefreshIcon /></button>
                    : <small>{LABELS.usageLoading}</small>}
            </div>
            {configured && usage.status === 'ready' && (usage.value.limits.length === 0
              ? <p className="set-usage-empty" data-testid="model-usage-empty">{LABELS.usageNoLimits}</p>
              : <div className="set-usage-list">
                {usage.value.limits.map((limit) => {
                  const percent = Math.max(0, Math.min(100, Math.round(limit.percent)))
                  const rateLimited = limit.status === 'rate-limited'
                  const limited = rateLimited || percent >= 100
                  const status = rateLimited ? LABELS.usageRateLimited : percent >= 100 ? LABELS.usageLimited : ''
                  const tone = limited ? 'limited' : percent >= 80 ? 'warning' : ''
                  const label = usageLimitLabel(limit.id)
                  const reset = limit.resetsAt
                    ? (zh ? `${formatResetTime(limit.resetsAt)} 重置` : `Resets ${formatResetTime(limit.resetsAt)}`)
                    : LABELS.usageResetUnavailable
                  return <div className="set-usage-item" key={limit.id} data-testid={`usage-${limit.id}`}>
                    <div className="set-usage-line"><strong>{label}</strong><span className={tone}>{percent}%</span></div>
                    <div className="set-usage-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i className={tone} style={{ width: `${percent}%` }} /></div>
                    <small className={limited ? 'limited' : undefined}>{status ? `${status} · ` : ''}{reset}</small>
                  </div>
                })}
              </div>)}
          </div>}
          <p className="set-account-hint">{providerAccountHint(provider)}</p>
        </div>
      </section>}

      <p className="set-page-hint set-capability-hint">{webNote} · {speechNote}</p>
    </div>
  </div>
}
