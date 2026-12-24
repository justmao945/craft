import type { ModelProvider, ModelPurpose, ModelRoute, ProviderId, ReasoningEffort, SettingsData } from '@craft/sdk'
import {
  LABELS,
  contextLabel,
  effortLabel,
  hasKey,
  parseThreshold,
  purposeHint,
  purposeLabel,
  tokenLabel,
  zh,
} from './data'
import { MAX_SUBAGENT_CONCURRENCY, MIN_SUBAGENT_CONCURRENCY, MODEL_PURPOSES, effortsForRoute, findModel } from './model-config'
import type { ModelDraft } from './model-config'
import { CheckIcon, Chevron, Notice, ProviderMark, PurposeIcon, SettingsNav, StatusPill, providerById } from './ui'

interface ModelsPageProps {
  catalog: ModelProvider[]
  data: SettingsData
  draft: ModelDraft
  dirty: boolean
  justSaved: boolean
  error: string
  catalogFallback: boolean
  settingsFallback: boolean
  onBack: () => void
  onOpenPurpose: (purpose: ModelPurpose) => void
  onOpenLogin: (provider: ProviderId) => void
  onThreshold: (text: string) => void
  onSubagentConcurrency: (value: number) => void
  onSave: () => void
}

export function ModelsPage({
  catalog,
  data,
  draft,
  dirty,
  justSaved,
  error,
  catalogFallback,
  settingsFallback,
  onBack,
  onOpenPurpose,
  onOpenLogin,
  onThreshold,
  onSubagentConcurrency,
  onSave,
}: ModelsPageProps) {
  const chatFound = findModel(catalog, draft.routes.chat)
  const threshold = parseThreshold(draft.threshold)
  const triggerTokens = threshold.value !== null && chatFound
    ? tokenLabel(chatFound.model.contextWindow * threshold.value / 100)
    : '—'
  const concurrency = draft.subagentConcurrency

  return <div className="set-root">
    <SettingsNav title={LABELS.model} onBack={onBack} />
    <div className="set-scroll" key="model">
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      {settingsFallback && <Notice tone="warning">{LABELS.settingsFallback}</Notice>}
      <section className="set-group">
        <p className="set-group-title">{LABELS.purposes}</p>
        <div className="set-purpose-list">
          {MODEL_PURPOSES.map((purpose) => {
            const route = draft.routes[purpose]
            const found = findModel(catalog, route)
            const provider = found?.provider ?? providerById(catalog, route.provider)
            const modelName = found?.model.name ?? route.model
            const context = found ? contextLabel(provider.id, found.model) : ''
            const ready = hasKey(data.apiKeys, route.provider)
            return <div className="set-purpose" key={purpose}>
              <button
                type="button"
                className="set-purpose-main"
                data-testid={`route-${purpose}`}
                aria-label={`${purposeLabel(purpose)}: ${modelName}, ${provider.name}`}
                onClick={() => onOpenPurpose(purpose)}
              >
                <span className={`set-purpose-icon ${purpose}`} aria-hidden="true"><PurposeIcon purpose={purpose} /></span>
                <span className="set-purpose-copy">
                  <span className="set-purpose-head">
                    <strong>{purposeLabel(purpose)}</strong>
                    <span className="set-purpose-hint">{purposeHint(purpose)}</span>
                  </span>
                  <span className="set-purpose-model">{modelName}</span>
                  <span className="set-purpose-meta">
                    <span>{provider.name}</span>
                    {context && <span>{context}</span>}
                    <span className="set-purpose-effort">{LABELS.effortMeta(effortLabel(route.effort))}</span>
                    <StatusPill ready={ready}>{ready ? LABELS.configured : LABELS.notConfigured}</StatusPill>
                  </span>
                </span>
                <Chevron />
              </button>
              {!ready && <div className="set-purpose-warning">
                <span>{LABELS.routeNoKey}</span>
                <button
                  type="button"
                  className="set-inline-action"
                  data-testid={`route-login-${purpose}`}
                  onClick={() => onOpenLogin(route.provider)}
                >{LABELS.routeLogin}</button>
              </div>}
            </div>
          })}
        </div>
      </section>

      <section className="set-group">
        <p className="set-group-title">{LABELS.generation}</p>
        <div className="set-card set-generation">
          <div className="set-setting set-compaction">
            <span>
              <strong>{LABELS.compaction}</strong>
              <small>{threshold.error ? LABELS.compactionInvalid : LABELS.compactionTrigger(triggerTokens)}</small>
            </span>
            <label className={`set-number${threshold.error ? ' invalid' : ''}`}>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                step={1}
                aria-label={LABELS.compaction}
                aria-invalid={threshold.error}
                data-testid="compaction-input"
                value={draft.threshold}
                onChange={(event) => onThreshold(event.target.value)}
              />
              <span>%</span>
            </label>
          </div>
          <div className="set-concurrency-block">
            <div className="set-setting set-concurrency">
              <span>
                <strong>{LABELS.subagentConcurrency}</strong>
                <small>{LABELS.subagentConcurrencyHint}</small>
              </span>
              <div className="set-stepper" role="group" aria-label={LABELS.subagentConcurrency}>
                <button
                  type="button"
                  className="set-stepper-btn"
                  aria-label={LABELS.subagentConcurrencyDecrease}
                  data-testid="subagent-concurrency-dec"
                  disabled={concurrency <= MIN_SUBAGENT_CONCURRENCY}
                  onClick={() => onSubagentConcurrency(concurrency - 1)}
                >−</button>
                <output
                  className="set-stepper-value"
                  aria-label={`${LABELS.subagentConcurrency}: ${concurrency}`}
                  aria-live="polite"
                  data-testid="subagent-concurrency-value"
                >{concurrency}</output>
                <button
                  type="button"
                  className="set-stepper-btn"
                  aria-label={LABELS.subagentConcurrencyIncrease}
                  data-testid="subagent-concurrency-inc"
                  disabled={concurrency >= MAX_SUBAGENT_CONCURRENCY}
                  onClick={() => onSubagentConcurrency(concurrency + 1)}
                >+</button>
              </div>
            </div>
            <p className="set-concurrency-note">{LABELS.subagentConcurrencyNote}</p>
          </div>
        </div>
      </section>
    </div>
    <div className="set-savebar">
      <div className="set-savebar-copy" aria-live="polite">
        {error
          ? <span className="set-savebar-status error" role="alert" data-testid="model-error"><span>{error}</span></span>
          : threshold.error
            ? <span className="set-savebar-status error" role="alert"><span>{LABELS.compactionInvalid}</span></span>
            : <span className={`set-savebar-status${dirty ? ' dirty' : ''}`} data-testid="model-dirty">
                {!dirty && <CheckIcon />}
                <span>{dirty ? LABELS.unsaved : justSaved ? LABELS.saved : LABELS.savedState}</span>
              </span>}
      </div>
      <button
        type="button"
        className="set-save set-save-inline"
        data-testid="model-save"
        disabled={!dirty || threshold.error}
        onClick={onSave}
      >{dirty ? LABELS.saveChanges : LABELS.saved}</button>
    </div>
  </div>
}

interface PurposePickerPageProps {
  catalog: ModelProvider[]
  apiKeys: SettingsData['apiKeys']
  purpose: ModelPurpose
  current: ModelRoute
  catalogFallback: boolean
  onBack: () => void
  onSelect: (route: ModelRoute) => void
  onEffort: (effort: ReasoningEffort) => void
  onLogin: (provider: ProviderId) => void
}

export function PurposePickerPage({
  catalog,
  apiKeys,
  purpose,
  current,
  catalogFallback,
  onBack,
  onSelect,
  onEffort,
  onLogin,
}: PurposePickerPageProps) {
  const currentFound = findModel(catalog, current)
  const efforts = currentFound ? effortsForRoute(catalog, current) : []
  const title = purpose === 'tasks'
    ? zh ? `选择${LABELS.purposeTasks}模型` : 'Choose scheduled runs'
    : zh ? `选择${purposeLabel(purpose)}模型` : `Choose ${purposeLabel(purpose).toLowerCase()} model`
  return <div className="set-root">
    <SettingsNav title={title} onBack={onBack} />
    <div className="set-scroll" key={`purpose-${purpose}`}>
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      <p className="set-page-hint">{purposeHint(purpose)}</p>
      {currentFound && <section className="set-card set-effort-panel" data-testid="effort-panel">
        <div className="set-effort-panel-head">
          <strong>{LABELS.effort}</strong>
          <span className="set-effort-panel-model" data-testid="effort-model-name">{currentFound.model.name}</span>
        </div>
        <div
          className="set-effort"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, efforts.length)}, 1fr)` }}
          role="group"
          aria-label={`${LABELS.effort}: ${currentFound.model.name}`}
        >
          {efforts.map((effort) => <button
            key={effort}
            type="button"
            className={current.effort === effort ? 'active' : ''}
            aria-pressed={current.effort === effort}
            data-testid={`effort-${effort}`}
            onClick={() => onEffort(effort)}
          >{effortLabel(effort)}</button>)}
        </div>
      </section>}
      <div className="set-picker-groups">
        {catalog.map((provider) => {
          const ready = hasKey(apiKeys, provider.id)
          return <section className="set-picker-group" key={provider.id} data-provider={provider.id}>
            <div className="set-picker-head">
              <ProviderMark provider={provider} />
              <div className="set-picker-title">
                <strong>{provider.name}</strong>
                <StatusPill ready={ready} />
              </div>
              {!ready && <button
                type="button"
                className="set-inline-action"
                data-testid={`picker-login-${provider.id}`}
                onClick={() => onLogin(provider.id)}
              >{LABELS.routeLogin}</button>}
            </div>
            {provider.models.length === 0
              ? <p className="set-picker-empty">{LABELS.noModels}</p>
              : <div className="set-picker-models" role="group" aria-label={provider.name}>
                  {provider.models.map((model) => {
                    const selected = current.provider === provider.id && current.model === model.id
                    return <button
                      key={model.id}
                      type="button"
                      className={`set-model-option${selected ? ' selected' : ''}`}
                      aria-pressed={selected}
                      data-testid={`route-option-${provider.id}-${model.id}`}
                      onClick={() => onSelect({
                        provider: provider.id,
                        model: model.id,
                        effort: selected ? current.effort : model.defaultEffort,
                      })}
                    >
                      <span className="set-model-copy">
                        <span className="set-model-name-row">
                          <strong>{model.name}</strong>
                          {selected && <span className="set-selected-tag">{LABELS.currentModel}</span>}
                        </span>
                        <span className="set-model-id">{model.id}</span>
                        {model.description && <span className="set-model-desc">{model.description}</span>}
                        <span className="set-model-meta">{contextLabel(provider.id, model)}</span>
                      </span>
                      <span className={`set-radio${selected ? ' selected' : ''}`} aria-hidden="true">
                        {selected && <CheckIcon />}
                      </span>
                    </button>
                  })}
                </div>}
          </section>
        })}
      </div>
    </div>
  </div>
}
