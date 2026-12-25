/** The model catalog Craft knows about: catalog data only, shared by the agent, the Android
 *  bridge and the Settings App. Network behavior lives in `src/agent/providers/`.
 *
 *  Two layers:
 *  - Provider catalog: identity, capabilities, endpoint and account pages (allowlisted endpoints
 *    only; stored settings can never redirect a key to another host).
 *  - Model definitions per provider: the stable model id users select in a route, wire model id,
 *    context window, accepted reasoning efforts and official list pricing. Kimi Code token usage is
 *    estimated with Open Platform per-token prices per the user's explicit choice. */

import type { AgentConfig } from './types'

export type ProviderId = 'deepseek' | 'opencode-go' | 'kimi-code'
export type ModelPurpose = 'chat' | 'development' | 'tasks' | 'subagent'
export type ReasoningEffort = 'none' | 'low' | 'high' | 'max'
export type CostCurrency = 'CNY' | 'USD'
/** How the `web` tool reaches the network: the provider's own service, Kimi Code's, or the keyless public stack. */
export type WebBackend = 'deepseek' | 'kimi' | 'public'

/** A purpose selects one allowlisted model and reasoning effort from the catalog. */
export interface ModelRoute {
  provider: ProviderId
  /** Stable catalog model id, never a URL or arbitrary wire value. */
  model: string
  /** Accepted by the selected model; normalized to its default when unsupported. */
  effort: ReasoningEffort
}

export interface ModelDefinition {
  id: string
  name: string
  description?: string
  contextWindow: number
  efforts: readonly ReasoningEffort[]
  defaultEffort: ReasoningEffort
}

export interface ModelPricing {
  currency: CostCurrency
  /** List prices per million tokens at the base rate (DeepSeek/Go off-peak; Open Platform for Kimi Code). */
  cacheHit: number
  cacheMiss: number
  output: number
  /** Multiplier inside the weekday peak windows (09:00-12:00 and 14:00-18:00 Beijing). */
  peakMultiplier: number
  /** Fee per direct web API request in the same currency; 0 when the public fallback is free;
   *  absent when the provider publishes no per-request price (never treated as free). */
  webRequestFee?: number
}

/** Internal catalog model: wire and pricing metadata stay out of the Settings-facing definition. */
export interface ModelCatalogEntry extends ModelDefinition {
  /** Model id sent in the OpenAI-compatible Chat Completions body. */
  wireModel: string
  /** Official per-token list pricing, or absent when the model has no published token price. */
  pricing?: ModelPricing
  vision: boolean
  tools: boolean
}

export interface ProviderCapabilities {
  web: WebBackend
  speech: boolean
  balance: boolean
  usage: boolean
}

/** Provider shape exposed to the Settings App. */
export interface ModelProvider {
  id: ProviderId
  name: string
  models: readonly ModelDefinition[]
  capabilities: ProviderCapabilities
}

export interface ProviderCatalogEntry extends ModelProvider {
  models: readonly ModelCatalogEntry[]
  id: ProviderId
  name: string
  /** Allowlisted Chat Completions endpoint; resolved from the catalog at runtime, never stored. */
  baseUrl: string
  /** Official page where this provider's API keys are created/managed. */
  keyUrl: string
  /** Model used when a legacy config names only the provider or a route has no valid model. */
  defaultModel: string
  /** Account balance endpoint for providers that expose one. */
  balanceUrl?: string
  /** Account usage-limits endpoint for providers that expose one. */
  usageUrl?: string
  /** Usage requests need the manifest-gated native Settings bridge when the endpoint has no CORS. */
  usageTransport?: 'webview' | 'native'
}

export interface ModelSettings {
  routes: Record<ModelPurpose, ModelRoute>
  apiKeys: Partial<Record<ProviderId, string>>
  compactionPercent: number
  /** Max subagents running at once per parent session (1-6, default 3). */
  subagentConcurrency: number
}

/** The raw stored config shape accepted from old and new native builds. */
export interface StoredModelSettingsInput {
  routes?: unknown
  /** Legacy single-provider setting before routes existed. */
  provider?: unknown
  apiKeys?: unknown
  /** Legacy root API key (pre-provider layout, DeepSeek only). */
  apiKey?: unknown
  /** Legacy global thinking effort, migrated into routes that lack their own effort. */
  reasoningEffort?: unknown
  compactionPercent?: unknown
  subagentConcurrency?: unknown
}

/** Identifies Craft to the inference gateways; providers ask for a genuine client identity. */
export const KAIWU_USER_AGENT = 'KaiwuCraft/0.1'
/** Default compaction trigger as a percent of the model context window. */
export const DEFAULT_COMPACTION_PERCENT = 50
/** Default max subagents running at once per parent session. */
export const DEFAULT_SUBAGENT_CONCURRENCY = 3
/** Upper bound of the per-session subagent concurrency setting. */
export const MAX_SUBAGENT_CONCURRENCY = 6
export const DEFAULT_PROVIDER_ID: ProviderId = 'deepseek'
export const MODEL_PURPOSES: readonly ModelPurpose[] = ['chat', 'development', 'tasks', 'subagent']

const DEEPSEEK_PRICING: ModelPricing = {
  currency: 'CNY',
  cacheHit: 0.02,
  cacheMiss: 1,
  output: 4,
  peakMultiplier: 2,
  webRequestFee: 0.005,
}

const OPENCODE_PRICING: ModelPricing = {
  currency: 'USD',
  cacheHit: 0.003,
  cacheMiss: 0.15,
  output: 0.6,
  peakMultiplier: 2,
  webRequestFee: 0,
}

/** Kimi Code tokens are estimated with official Open Platform prices per the user's choice; no
 *  peak multiplier applies, and Kimi's web search/fetch services publish no per-request price. */
const KIMI_K3_1_PRO_PRICING: ModelPricing = {
  currency: 'CNY',
  cacheHit: 1.3,
  cacheMiss: 13,
  output: 68,
  peakMultiplier: 1,
}

const KIMI_K3_2_FLASH_PRICING: ModelPricing = {
  currency: 'CNY',
  cacheHit: 0.04,
  cacheMiss: 2,
  output: 8,
  peakMultiplier: 1,
}

const PROVIDERS: Record<ProviderId, ProviderCatalogEntry> = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/chat/completions',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-flash',
    capabilities: { web: 'deepseek', speech: true, balance: true, usage: false },
    balanceUrl: 'https://api.deepseek.com/user/balance',
    models: [
      {
        id: 'deepseek-flash',
        name: 'DeepSeek Flash',
        description: '1M-context flagship chat model with reasoning effort control.',
        wireModel: 'deepseek-flash',
        contextWindow: 1_000_000,
        efforts: ['none', 'low', 'high', 'max'],
        defaultEffort: 'high',
        vision: true,
        tools: true,
        pricing: DEEPSEEK_PRICING,
      },
    ],
  },
  'opencode-go': {
    id: 'opencode-go',
    name: 'OpenCode Go',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
    keyUrl: 'https://opencode.ai/console',
    defaultModel: 'deepseek-v4.1-flash',
    capabilities: { web: 'public', speech: false, balance: false, usage: true },
    usageUrl: 'https://opencode.ai/inference/go/v1/usage',
    models: [
      {
        id: 'deepseek-v4.1-flash',
        name: 'DeepSeek V4.1 Flash',
        description: 'OpenCode Go DeepSeek V4.1 Flash with 1M context.',
        wireModel: 'deepseek-v4.1-flash',
        contextWindow: 1_000_000,
        // Go's DeepSeek V4.1 Flash ladder starts at low; thinking cannot be switched off by effort alone.
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
        vision: true,
        tools: true,
        pricing: OPENCODE_PRICING,
      },
    ],
  },
  'kimi-code': {
    id: 'kimi-code',
    name: 'Kimi Code',
    baseUrl: 'https://api.kimi.com/coding/v1/chat/completions',
    keyUrl: 'https://www.kimi.com/code/console',
    defaultModel: 'k3.2-flash',
    capabilities: { web: 'kimi', speech: false, balance: false, usage: true },
    usageUrl: 'https://api.kimi.com/coding/v1/usages',
    usageTransport: 'native',
    models: [
      {
        id: 'k3.2-flash',
        name: 'Kimi K3.2 Flash',
        description: '1M-context coding model balancing speed and cost (Kimi Code subscription).',
        wireModel: 'k3.2-flash',
        contextWindow: 1_048_576,
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
        vision: true,
        tools: true,
        pricing: KIMI_K3_2_FLASH_PRICING,
      },
      {
        id: 'k3.1-pro',
        name: 'Kimi K3.1 Pro',
        description: 'Flagship 1M-context coding model (Kimi Code subscription; thinking always on).',
        wireModel: 'k3.1-pro',
        contextWindow: 1_048_576,
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
        vision: true,
        tools: true,
        pricing: KIMI_K3_1_PRO_PRICING,
      },
    ],
  },
}

export const PROVIDER_IDS: readonly ProviderId[] = ['deepseek', 'opencode-go', 'kimi-code']

export function isProviderId(value: unknown): value is ProviderId {
  return value === 'deepseek' || value === 'opencode-go' || value === 'kimi-code'
}

export function isModelPurpose(value: unknown): value is ModelPurpose {
  return value === 'chat' || value === 'development' || value === 'tasks' || value === 'subagent'
}

/** The catalog entry for a provider id; unknown or absent values fall back to DeepSeek. */
export function providerInfo(id: string | undefined | null): ProviderCatalogEntry {
  return PROVIDERS[isProviderId(id) ? id : DEFAULT_PROVIDER_ID]
}

export function providerList(): readonly ProviderCatalogEntry[] {
  return PROVIDER_IDS.map((id) => PROVIDERS[id])
}

/** Strict allowlist lookup for a model inside a provider. */
export function findModel(providerId: unknown, modelId: unknown): ModelCatalogEntry | undefined {
  if (!isProviderId(providerId) || typeof modelId !== 'string') return undefined
  return PROVIDERS[providerId].models.find((model) => model.id === modelId)
}

/** Safe catalog lookup: unknown providers/models resolve to the provider's allowlisted default.
 *  Accepts a stable model id or a resolved wire model id so runtime pricing/context lookups work
 *  even when a future catalog entry maps the two differently. */
export function modelInfo(providerId: string | undefined | null, modelId?: string | null): ModelCatalogEntry {
  const provider = providerInfo(providerId)
  return findModel(provider.id, modelId)
    ?? provider.models.find((model) => model.wireModel === modelId)
    ?? provider.models.find((model) => model.id === provider.defaultModel)
    ?? provider.models[0]
}

export function providerDefaultModel(providerId: string | undefined | null): ModelCatalogEntry {
  return modelInfo(providerId, undefined)
}

export function defaultRoute(providerId: string | undefined | null = DEFAULT_PROVIDER_ID, legacyEffort?: unknown): ModelRoute {
  const provider = providerInfo(providerId)
  const model = modelInfo(provider.id, provider.defaultModel)
  return { provider: provider.id, model: model.id, effort: normalizeEffort(provider.id, model.id, legacyEffort) }
}

export const DEFAULT_ROUTES: Record<ModelPurpose, ModelRoute> = {
  chat: defaultRoute(),
  development: defaultRoute(),
  tasks: defaultRoute(),
  subagent: defaultRoute(),
}

export function isValidModelRoute(value: unknown): value is ModelRoute {
  if (!value || typeof value !== 'object') return false
  const route = value as Partial<ModelRoute>
  if (!isProviderId(route.provider) || typeof route.model !== 'string') return false
  const model = findModel(route.provider, route.model)
  return model !== undefined
    && typeof route.effort === 'string'
    && model.efforts.includes(route.effort as ReasoningEffort)
}

/** Resolves any stored route value to an allowlisted provider/model/effort pair. Unknown providers
 *  fall back to `fallbackProvider` (or DeepSeek); an unknown model on a valid provider falls back
 *  to that provider's default model, so a stored payload can never redirect a key to another host.
 *  A route without its own effort uses `legacyEffort` only when the resolved model accepts it. */
export function normalizeModelRoute(value: unknown, fallbackProvider?: unknown, legacyEffort?: unknown): ModelRoute {
  const fallbackProviderId = isProviderId(fallbackProvider) ? fallbackProvider : DEFAULT_PROVIDER_ID
  if (!value || typeof value !== 'object') return defaultRoute(fallbackProviderId, legacyEffort)
  const route = value as Partial<ModelRoute>
  if (!isProviderId(route.provider)) return defaultRoute(fallbackProviderId, legacyEffort)
  const model = findModel(route.provider, route.model) ?? providerDefaultModel(route.provider)
  const effort = route.effort === undefined || route.effort === null ? legacyEffort : route.effort
  return { provider: route.provider, model: model.id, effort: normalizeEffort(route.provider, model.id, effort) }
}

/** Normalizes every purpose route; a legacy provider-only config maps every purpose to that
 *  provider's default model (existing users keep their provider and keys). A missing tasks route
 *  copies the normalized chat route so existing scheduled tasks keep their model and effort. */
export function normalizeModelRoutes(routes: unknown, legacyProvider?: unknown, legacyEffort?: unknown): Record<ModelPurpose, ModelRoute> {
  const fallbackProviderId = isProviderId(legacyProvider) ? legacyProvider : DEFAULT_PROVIDER_ID
  const fallback = defaultRoute(fallbackProviderId, legacyEffort)
  const entries = routes && typeof routes === 'object' && !Array.isArray(routes)
    ? routes as Record<string, unknown>
    : undefined
  const out = {} as Record<ModelPurpose, ModelRoute>
  for (const purpose of MODEL_PURPOSES) {
    if (purpose === 'tasks' && (!entries || entries.tasks === undefined || entries.tasks === null)) {
      out.tasks = { ...out.chat }
      continue
    }
    out[purpose] = entries && entries[purpose] !== undefined && entries[purpose] !== null
      ? normalizeModelRoute(entries[purpose], fallbackProviderId, legacyEffort)
      : { ...fallback }
  }
  return out
}

function normalizeApiKeys(rawKeys: unknown, legacyKey: unknown): Partial<Record<ProviderId, string>> {
  const keys: Partial<Record<ProviderId, string>> = {}
  if (rawKeys && typeof rawKeys === 'object' && !Array.isArray(rawKeys)) {
    const stored = rawKeys as Record<string, unknown>
    for (const id of PROVIDER_IDS) {
      if (typeof stored[id] === 'string') keys[id] = stored[id] as string
    }
  } else if (typeof legacyKey === 'string' && legacyKey) {
    // Pre-provider storage kept one key at the root; it belonged to DeepSeek.
    keys.deepseek = legacyKey
  }
  return keys
}

/** Normalizes the per-session subagent limit: missing/invalid falls back to 3, finite numbers
 *  round to whole subagents and clamp to 1..6. */
export function normalizeSubagentConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SUBAGENT_CONCURRENCY
  return Math.min(MAX_SUBAGENT_CONCURRENCY, Math.max(1, Math.round(value)))
}

/** Normalizes stored/legacy settings into the current contract without ever trusting endpoints. */
export function normalizeModelSettings(input: unknown): ModelSettings {
  const raw = input && typeof input === 'object' && !Array.isArray(input)
    ? input as StoredModelSettingsInput
    : {}
  const routes = normalizeModelRoutes(raw.routes, raw.provider, raw.reasoningEffort)
  const apiKeys = normalizeApiKeys(raw.apiKeys, raw.apiKey)
  const rawPercent = typeof raw.compactionPercent === 'number' ? raw.compactionPercent : undefined
  return {
    routes,
    apiKeys,
    compactionPercent: rawPercent && rawPercent > 0 && rawPercent <= 100 ? rawPercent : DEFAULT_COMPACTION_PERCENT,
    subagentConcurrency: normalizeSubagentConcurrency(raw.subagentConcurrency),
  }
}

export function defaultModelSettings(): ModelSettings {
  return normalizeModelSettings({})
}

/** Keeps a saved effort only when the selected model accepts it, else the model's default. */
export function normalizeEffort(providerId: string | undefined | null, modelId: string | undefined | null, effort: unknown): ReasoningEffort {
  const model = modelInfo(providerId, modelId)
  return model.efforts.includes(effort as ReasoningEffort) ? effort as ReasoningEffort : model.defaultEffort
}

export function normalizeModelEffort(route: ModelRoute, effort: unknown): ReasoningEffort {
  const safe = normalizeModelRoute(route)
  return normalizeEffort(safe.provider, safe.model, effort)
}

export interface ResolvedModel {
  provider: ProviderCatalogEntry
  model: ModelCatalogEntry
  route: ModelRoute
  effort: ReasoningEffort
  baseUrl: string
  wireModel: string
  contextWindow: number
  efforts: readonly ReasoningEffort[]
  defaultEffort: ReasoningEffort
}

/** Safe route resolution used by runtime/adapters/pricing: never trusts endpoint or model input. */
export function resolveModelRoute(value: unknown, fallbackProvider?: unknown, legacyEffort?: unknown): ResolvedModel {
  const route = normalizeModelRoute(value, fallbackProvider, legacyEffort)
  const provider = providerInfo(route.provider)
  const model = modelInfo(provider.id, route.model)
  return {
    provider,
    model,
    route: { provider: provider.id, model: model.id, effort: route.effort },
    effort: route.effort,
    baseUrl: provider.baseUrl,
    wireModel: model.wireModel,
    contextWindow: model.contextWindow,
    efforts: model.efforts,
    defaultEffort: model.defaultEffort,
  }
}

/** Resolves one purpose's route into the concrete config the agent and adapters use. */
export function resolveAgentConfig(settings: ModelSettings, purpose: ModelPurpose = 'chat'): AgentConfig {
  const normalized = normalizeModelSettings(settings)
  const purposeKey: ModelPurpose = isModelPurpose(purpose) ? purpose : 'chat'
  const resolved = resolveModelRoute(normalized.routes[purposeKey], normalized.routes.chat.provider)
  const providerId = resolved.provider.id
  return {
    provider: providerId,
    apiKey: normalized.apiKeys[providerId] ?? '',
    baseUrl: resolved.baseUrl,
    model: resolved.wireModel,
    reasoningEffort: resolved.effort,
    contextWindow: resolved.contextWindow,
    compactionPercent: normalized.compactionPercent,
    subagentConcurrency: normalized.subagentConcurrency,
  }
}

/** List pricing is per model; models without a published token price return undefined. Kimi Code
 *  token pricing uses official Open Platform list prices by the user's choice. */
export function modelPricing(providerId: unknown, modelId: unknown): ModelPricing | undefined {
  if (!isProviderId(providerId) || typeof modelId !== 'string') return undefined
  const provider = PROVIDERS[providerId]
  return (provider.models.find((model) => model.id === modelId)
    ?? provider.models.find((model) => model.wireModel === modelId))?.pricing
}
