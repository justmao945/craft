import type { AgentDefinition, AgentToolInfo, AgentVariant, ModelProvider, ModelPurpose, ModelRoute, ProviderId, ReasoningEffort, SettingsData } from '@craft/sdk'
import {
  LABELS,
  contextLabel,
  effortLabel,
  hasKey,
  parseThreshold,
  purposeHint,
  purposeLabel,
  tokenLabel,
} from './data'
import {
  definitionFor,
  promptNoteText,
  promptTitle,
  variantHint,
  variantTitle,
} from './agent-definitions'
import { MAX_SUBAGENT_CONCURRENCY, MIN_SUBAGENT_CONCURRENCY, effortsForRoute, findModel } from './model-config'
import type { ModelDraft, ModelSaveState } from './model-config'
import { AutoSaveStatus, Chevron, Notice, ProviderMark, SettingsNav, StatusPill, providerById } from './ui'

function ToolList({ variant, tools }: { variant: string; tools: AgentToolInfo[] }) {
  if (tools.length === 0) return <p className="set-agent-empty">{LABELS.agentNoTools}</p>
  return <ul className="set-tool-list">
    {tools.map((tool) => <li key={tool.name} data-testid={`agent-tool-${variant}-${tool.name}`}>
      <code>{tool.name}</code>
      {tool.description && <p>{tool.description}</p>}
    </li>)}
  </ul>
}

function VariantDisclosures({ purpose, variant }: { purpose: ModelPurpose; variant: AgentVariant }) {
  const title = variantTitle(purpose, variant.id)
  const hint = variantHint(purpose, variant.id)
  return <div className="set-agent-variant" data-testid={`agent-variant-${variant.id}`}>
    {(title || hint) && <div className="set-agent-variant-head">
      {title && <strong>{title}</strong>}
      {hint && <small>{hint}</small>}
    </div>}
    {variant.notes.length > 0 && <ul className="set-agent-notes">
      {variant.notes.map((note) => <li key={note} data-note={note}>{promptNoteText(note)}</li>)}
    </ul>}
    <details className="set-disclosure" data-testid={`agent-prompt-${variant.id}`}>
      <summary>
        <span>{promptTitle(variant.notes)}</span>
        <Chevron />
      </summary>
      <pre className="set-prompt-text">{variant.prompt}</pre>
    </details>
    <details className="set-disclosure" data-testid={`agent-tools-${variant.id}`}>
      <summary>
        <span>{LABELS.agentTools}<small>· {variant.tools.length > 0 ? variant.tools.length : LABELS.agentNoToolsSummary}</small></span>
        <Chevron />
      </summary>
      <ToolList variant={variant.id} tools={variant.tools} />
    </details>
  </div>
}

interface AgentDetailPageProps {
  catalog: ModelProvider[]
  apiKeys: SettingsData['apiKeys']
  purpose: ModelPurpose
  route: ModelRoute
  draft: ModelDraft
  save: ModelSaveState
  catalogFallback: boolean
  settingsFallback: boolean
  definitions: AgentDefinition[]
  definitionsFallback: boolean
  onBack: () => void
  onOpenModel: () => void
  onLogin: (provider: ProviderId) => void
  onEffort: (effort: ReasoningEffort) => void
  onThreshold: (text: string) => void
  onThresholdBlur: () => void
  onSubagentConcurrency: (value: number) => void
  onRetry: () => void
}

export function AgentDetailPage({
  catalog,
  apiKeys,
  purpose,
  route,
  draft,
  save,
  catalogFallback,
  settingsFallback,
  definitions,
  definitionsFallback,
  onBack,
  onOpenModel,
  onLogin,
  onEffort,
  onThreshold,
  onThresholdBlur,
  onSubagentConcurrency,
  onRetry,
}: AgentDetailPageProps) {
  const found = findModel(catalog, route)
  const provider = found?.provider ?? providerById(catalog, route.provider)
  const modelName = found?.model.name ?? route.model
  const context = found ? contextLabel(provider.id, found.model) : ''
  const ready = hasKey(apiKeys, route.provider)
  const efforts = effortsForRoute(catalog, route)
  const threshold = parseThreshold(draft.threshold)
  const triggerTokens = threshold.value !== null && found
    ? tokenLabel(found.model.contextWindow * threshold.value / 100)
    : '—'
  const concurrency = draft.subagentConcurrency
  const definition = definitionFor(definitions, purpose)

  return <div className="set-root" data-testid={`agent-detail-${purpose}`}>
    <SettingsNav title={purposeLabel(purpose)} onBack={onBack} />
    <div className="set-scroll" key={`agent-${purpose}`}>
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      {settingsFallback && <Notice tone="warning">{LABELS.settingsFallback}</Notice>}
      <p className="set-page-hint">{purposeHint(purpose)}</p>
      <AutoSaveStatus save={save} onRetry={onRetry} />

      <section className="set-group">
        <p className="set-group-title">{LABELS.agentRoute}</p>
        <div className="set-card set-agent-model-card">
          <button
            type="button"
            className="set-agent-model-row"
            data-testid="agent-model-route"
            aria-label={`${LABELS.agentChangeModel}: ${modelName}, ${provider.name}`}
            onClick={onOpenModel}
          >
            <ProviderMark provider={provider} />
            <span className="set-agent-model-copy">
              <strong>{modelName}</strong>
              <small>{provider.name}{context ? ` · ${context}` : ''}</small>
            </span>
            <StatusPill ready={ready}>{ready ? LABELS.configured : LABELS.notConfigured}</StatusPill>
            <Chevron />
          </button>
          {!ready && <div className="set-agent-warning set-agent-model-warning">
            <span>{LABELS.routeNoKey}</span>
            <button
              type="button"
              className="set-inline-action"
              data-testid="agent-detail-login"
              onClick={() => onLogin(route.provider)}
            >{LABELS.routeLogin}</button>
          </div>}
        </div>
      </section>

      <section className="set-group">
        <p className="set-group-title">{LABELS.agentPreferences}</p>
        <div className="set-card set-agent-prefs">
          <div className="set-agent-pref">
            <div className="set-setting">
              <strong>{LABELS.effort}</strong>
              <small>{LABELS.effortHint}</small>
            </div>
            {efforts.length > 0 && <div
              className="set-effort"
              style={{ gridTemplateColumns: `repeat(${Math.max(1, efforts.length)}, 1fr)` }}
              role="group"
              aria-label={`${LABELS.effort}: ${modelName}`}
              data-testid="effort-panel"
            >
              {efforts.map((effort) => <button
                key={effort}
                type="button"
                className={route.effort === effort ? 'active' : ''}
                aria-pressed={route.effort === effort}
                data-testid={`effort-${effort}`}
                onClick={() => onEffort(effort)}
              >{effortLabel(effort)}</button>)}
            </div>}
          </div>
          {purpose === 'chat' && <div className="set-agent-pref set-setting set-compaction">
            <span>
              <strong>{LABELS.compaction}</strong>
              <small>{threshold.error ? LABELS.compactionInvalid : LABELS.compactionTrigger(triggerTokens)}</small>
              <small>{LABELS.agentCompactionHint}</small>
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
                onBlur={onThresholdBlur}
              />
              <span>%</span>
            </label>
          </div>}
          {purpose === 'subagent' && <div className="set-concurrency-block">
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
          </div>}
        </div>
      </section>

      <section className="set-group">
        <p className="set-group-title">{LABELS.agentContext}</p>
        <div className="set-card set-agent-context">
          {definitionsFallback && <p className="set-agent-empty">{LABELS.agentDefinitionsFallback}</p>}
          {definition
            ? definition.variants.map((variant) => <VariantDisclosures key={variant.id} purpose={purpose} variant={variant} />)
            : !definitionsFallback && <p className="set-agent-empty" data-testid="agent-definition-missing">{LABELS.agentDefinitionUnavailable}</p>}
        </div>
      </section>
    </div>
  </div>
}
