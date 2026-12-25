import type { ModelProvider, ModelPurpose, ModelRoute, ProviderId, SettingsData } from '@craft/sdk'
import {
  LABELS,
  contextLabel,
  effortLabel,
  hasKey,
  purposeHint,
  purposeLabel,
} from './data'
import { MODEL_PURPOSES, findModel } from './model-config'
import type { ModelDraft, ModelSaveState } from './model-config'
import { AgentIcon, AutoSaveStatus, CheckIcon, Chevron, Notice, ProviderMark, SettingsNav, StatusPill, providerById } from './ui'

interface AgentsPageProps {
  catalog: ModelProvider[]
  data: SettingsData
  draft: ModelDraft
  catalogFallback: boolean
  settingsFallback: boolean
  definitionsFallback: boolean
  onBack: () => void
  onOpenAgent: (purpose: ModelPurpose) => void
  onLogin: (provider: ProviderId) => void
}

export function AgentsPage({
  catalog,
  data,
  draft,
  catalogFallback,
  settingsFallback,
  definitionsFallback,
  onBack,
  onOpenAgent,
  onLogin,
}: AgentsPageProps) {
  return <div className="set-root">
    <SettingsNav title={LABELS.agents} onBack={onBack} />
    <div className="set-scroll" key="agents">
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      {settingsFallback && <Notice tone="warning">{LABELS.settingsFallback}</Notice>}
      {definitionsFallback && <Notice tone="warning">{LABELS.agentDefinitionsFallback}</Notice>}
      <p className="set-page-hint">{LABELS.agentsHint}</p>
      <div className="set-agent-list">
        {MODEL_PURPOSES.map((purpose) => {
          const route = draft.routes[purpose]
          const found = findModel(catalog, route)
          const provider = found?.provider ?? providerById(catalog, route.provider)
          const modelName = found?.model.name ?? route.model
          const context = found ? contextLabel(provider.id, found.model) : ''
          const ready = hasKey(data.apiKeys, route.provider)
          return <div className="set-agent-card" key={purpose}>
            <button
              type="button"
              className="set-agent-main"
              data-testid={`agent-${purpose}`}
              aria-label={`${purposeLabel(purpose)}: ${modelName}, ${provider.name}`}
              onClick={() => onOpenAgent(purpose)}
            >
              <span className={`set-agent-icon ${purpose}`} aria-hidden="true"><AgentIcon purpose={purpose} /></span>
              <span className="set-agent-copy">
                <span className="set-agent-head">
                  <strong>{purposeLabel(purpose)}</strong>
                  <span className="set-agent-hint">{purposeHint(purpose)}</span>
                </span>
                <span className="set-agent-model">{modelName}</span>
                <span className="set-agent-meta">
                  <span>{provider.name}</span>
                  {context && <span>{context}</span>}
                  <span>{LABELS.effortMeta(effortLabel(route.effort))}</span>
                  <StatusPill ready={ready}>{ready ? LABELS.configured : LABELS.notConfigured}</StatusPill>
                </span>
              </span>
              <Chevron />
            </button>
            {!ready && <div className="set-agent-warning">
              <span>{LABELS.routeNoKey}</span>
              <button
                type="button"
                className="set-inline-action"
                data-testid={`agent-login-${purpose}`}
                onClick={() => onLogin(route.provider)}
              >{LABELS.routeLogin}</button>
            </div>}
          </div>
        })}
      </div>
    </div>
  </div>
}

interface AgentModelPageProps {
  catalog: ModelProvider[]
  apiKeys: SettingsData['apiKeys']
  purpose: ModelPurpose
  current: ModelRoute
  save: ModelSaveState
  catalogFallback: boolean
  onBack: () => void
  onSelect: (route: ModelRoute) => void
  onLogin: (provider: ProviderId) => void
  onRetry: () => void
}

export function AgentModelPage({
  catalog,
  apiKeys,
  purpose,
  current,
  save,
  catalogFallback,
  onBack,
  onSelect,
  onLogin,
  onRetry,
}: AgentModelPageProps) {
  return <div className="set-root">
    <SettingsNav title={LABELS.pickModel} onBack={onBack} />
    <div className="set-scroll" key={`agent-model-${purpose}`}>
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      <p className="set-page-hint">{purposeLabel(purpose)} · {LABELS.agentModelPickerHint}</p>
      <AutoSaveStatus save={save} onRetry={onRetry} />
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
