/** The model providers Craft knows about: catalog data only, shared by the agent, the Android
 *  bridge and the Settings App. Network behavior lives in `src/agent/providers/`. */

export type ProviderId = 'deepseek' | 'opencode-go'
export type ReasoningEffort = 'none' | 'low' | 'high' | 'max'
export type CostCurrency = 'CNY' | 'USD'
/** How the `web` tool reaches the network: the provider's own service, or the keyless public stack. */
export type WebBackend = 'deepseek' | 'public'

export interface ProviderPricing {
  currency: CostCurrency
  /** List prices per million tokens at the base rate (DeepSeek off-peak, Go off-peak). */
  cacheHit: number
  cacheMiss: number
  output: number
  /** Multiplier inside the weekday peak windows (09:00-12:00 and 14:00-18:00 Beijing). */
  peakMultiplier: number
  /** Fee per direct web API request in the same currency; 0 when the public fallback is free. */
  webRequestFee: number
}

export interface ProviderCapabilities {
  web: WebBackend
  speech: boolean
  balance: boolean
  usage: boolean
}

export interface ModelProviderInfo {
  id: ProviderId
  name: string
  /** Model id shown to the user; OpenCode's config namespace is `opencode-go/<model-id>`. */
  model: string
  /** Model id sent in the OpenAI-compatible Chat Completions body. */
  wireModel: string
  baseUrl: string
  contextWindow: number
  efforts: readonly ReasoningEffort[]
  defaultEffort: ReasoningEffort
  capabilities: ProviderCapabilities
  pricing: ProviderPricing
  /** Account balance endpoint for providers that expose one. */
  balanceUrl?: string
  /** Account usage-limits endpoint for providers that expose one. */
  usageUrl?: string
}

/** Identifies Craft to the inference gateways; OpenCode Go asks for a client-specific User-Agent. */
export const KAIWU_USER_AGENT = 'KaiwuCraft/0.1'
/** Default compaction trigger as a percent of the model context window. */
export const DEFAULT_COMPACTION_PERCENT = 50

const PROVIDERS: Record<ProviderId, ModelProviderInfo> = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    model: 'deepseek-flash',
    wireModel: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com/chat/completions',
    contextWindow: 1_000_000,
    efforts: ['none', 'low', 'high', 'max'],
    defaultEffort: 'high',
    capabilities: { web: 'deepseek', speech: true, balance: true, usage: false },
    pricing: {
      currency: 'CNY',
      cacheHit: 0.02,
      cacheMiss: 1,
      output: 4,
      peakMultiplier: 2,
      webRequestFee: 0.005,
    },
    balanceUrl: 'https://api.deepseek.com/user/balance',
  },
  'opencode-go': {
    id: 'opencode-go',
    name: 'OpenCode Go',
    model: 'opencode-go/deepseek-v4.1-flash',
    wireModel: 'deepseek-v4.1-flash',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
    contextWindow: 1_000_000,
    // Go's DeepSeek V4.1 Flash ladder starts at low; thinking cannot be switched off by effort alone.
    efforts: ['low', 'high', 'max'],
    defaultEffort: 'high',
    capabilities: { web: 'public', speech: false, balance: false, usage: true },
    usageUrl: 'https://opencode.ai/inference/go/v1/usage',
    pricing: {
      currency: 'USD',
      cacheHit: 0.003,
      cacheMiss: 0.15,
      output: 0.6,
      peakMultiplier: 2,
      webRequestFee: 0,
    },
  },
}

export const PROVIDER_IDS: readonly ProviderId[] = ['deepseek', 'opencode-go']

export function isProviderId(value: unknown): value is ProviderId {
  return value === 'deepseek' || value === 'opencode-go'
}

/** The catalog entry for a provider id; unknown or absent values fall back to DeepSeek. */
export function providerInfo(id: string | undefined | null): ModelProviderInfo {
  return PROVIDERS[isProviderId(id) ? id : 'deepseek']
}

export function providerList(): readonly ModelProviderInfo[] {
  return PROVIDER_IDS.map((id) => PROVIDERS[id])
}

/** Keeps a saved effort only when the provider accepts it, else the provider's default. */
export function normalizeEffort(provider: ProviderId, effort: string | undefined): ReasoningEffort {
  const info = PROVIDERS[provider]
  return info.efforts.includes(effort as ReasoningEffort) ? effort as ReasoningEffort : info.defaultEffort
}
