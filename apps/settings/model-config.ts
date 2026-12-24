import { settings } from '@craft/sdk'
import type {
  ModelDefinition,
  ModelProvider,
  ModelPurpose,
  ModelRoute,
  ProviderId,
  ReasoningEffort,
  SettingsData,
} from '@craft/sdk'

const zhFallback = navigator.language.toLowerCase().startsWith('zh')

export const PROVIDER_IDS: ProviderId[] = ['deepseek', 'opencode-go', 'kimi-code']
export const MODEL_PURPOSES: ModelPurpose[] = ['chat', 'development', 'tasks', 'subagent']
const EFFORTS: ReasoningEffort[] = ['none', 'low', 'high', 'max']
export const DEFAULT_SUBAGENT_CONCURRENCY = 3
export const MIN_SUBAGENT_CONCURRENCY = 1
export const MAX_SUBAGENT_CONCURRENCY = 6

/** Mirrors src/shared/providers.ts: unused values default to 3, finite numbers round and clamp 1..6. */
export function normalizeSubagentConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SUBAGENT_CONCURRENCY
  return Math.min(MAX_SUBAGENT_CONCURRENCY, Math.max(MIN_SUBAGENT_CONCURRENCY, Math.round(value)))
}

export interface ModelDraft {
  routes: Record<ModelPurpose, ModelRoute>
  threshold: string
  subagentConcurrency: number
}

export interface ModelBaseline {
  routes: Record<ModelPurpose, ModelRoute>
  compactionPercent: number
  subagentConcurrency: number
}

const deepseekFallback: ModelDefinition = {
  id: 'deepseek-flash',
  name: 'DeepSeek Flash',
  description: zhFallback ? '日常对话与开发' : 'Everyday chat and development',
  contextWindow: 1_000_000,
  efforts: ['none', 'low', 'high', 'max'],
  defaultEffort: 'high',
}

/** Minimal contract-shaped catalog used only when the host bridge is unavailable or outdated. */
export const FALLBACK_CATALOG: ModelProvider[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    models: [deepseekFallback],
    capabilities: { web: 'deepseek', speech: true, balance: true, usage: false },
  },
  {
    id: 'opencode-go',
    name: 'OpenCode Go',
    models: [{
      id: 'deepseek-v4.1-flash',
      name: 'DeepSeek V4.1 Flash',
      contextWindow: 1_000_000,
      efforts: ['low', 'high', 'max'],
      defaultEffort: 'high',
    }],
    capabilities: { web: 'public', speech: false, balance: false, usage: true },
  },
  {
    id: 'kimi-code',
    name: 'Kimi Code',
    models: [
      {
        id: 'k3.2-flash',
        name: 'Kimi K3.2 Flash',
        contextWindow: 1_048_576,
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
      },
      {
        id: 'k3.1-pro',
        name: 'Kimi K3.1 Pro',
        contextWindow: 1_048_576,
        efforts: ['low', 'high', 'max'],
        defaultEffort: 'high',
      },
    ],
    capabilities: { web: 'public', speech: false, balance: false, usage: true },
  },
]

export const asRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const isProviderId = (value: unknown): value is ProviderId =>
  typeof value === 'string' && (PROVIDER_IDS as string[]).includes(value)

export const isEffort = (value: unknown): value is ReasoningEffort =>
  typeof value === 'string' && (EFFORTS as string[]).includes(value)

export const isPurpose = (value: unknown): value is ModelPurpose =>
  typeof value === 'string' && (MODEL_PURPOSES as string[]).includes(value)

const effortForModel = (model: ModelDefinition, effort: ReasoningEffort): ReasoningEffort =>
  model.efforts.includes(effort) ? effort : model.defaultEffort

export const cloneRoutes = (routes: Record<ModelPurpose, ModelRoute>): Record<ModelPurpose, ModelRoute> => ({
  chat: { ...routes.chat },
  development: { ...routes.development },
  tasks: { ...routes.tasks },
  subagent: { ...routes.subagent },
})

export const sameRoutes = (a: Record<ModelPurpose, ModelRoute>, b: Record<ModelPurpose, ModelRoute>) =>
  MODEL_PURPOSES.every((purpose) =>
    a[purpose]?.provider === b[purpose]?.provider
    && a[purpose]?.model === b[purpose]?.model
    && a[purpose]?.effort === b[purpose]?.effort)

export const findModel = (catalog: ModelProvider[], route: ModelRoute | undefined) => {
  if (!route) return null
  const provider = catalog.find((item) => item.id === route.provider)
  const model = provider?.models.find((item) => item.id === route.model)
  return provider && model ? { provider, model } : null
}

/** The default route uses the DeepSeek catalog's first model, as agreed with the host. */
export const defaultRoute = (catalog: ModelProvider[]): ModelRoute => {
  const deepseek = catalog.find((provider) => provider.id === 'deepseek')?.models[0]
  if (deepseek) {
    return { provider: 'deepseek', model: deepseek.id, effort: effortForModel(deepseek, deepseek.defaultEffort) }
  }
  for (const provider of catalog) {
    const model = provider.models[0]
    if (model) {
      return { provider: provider.id, model: model.id, effort: effortForModel(model, model.defaultEffort) }
    }
  }
  return { provider: 'deepseek', model: deepseekFallback.id, effort: deepseekFallback.defaultEffort }
}

export const defaultRoutes = (catalog: ModelProvider[]): Record<ModelPurpose, ModelRoute> => {
  const route = defaultRoute(catalog)
  return { chat: { ...route }, development: { ...route }, tasks: { ...route }, subagent: { ...route } }
}

/** Keeps an effort only when the route's model accepts it, else that model's default. */
export const normalizedEffort = (catalog: ModelProvider[], route: ModelRoute, effort: ReasoningEffort): ReasoningEffort => {
  const found = findModel(catalog, route)
  if (!found) return effort
  return effortForModel(found.model, effort)
}

export const effortsForRoute = (catalog: ModelProvider[], route: ModelRoute): ReasoningEffort[] => {
  const found = findModel(catalog, route)
  return found?.model.efforts.length ? [...found.model.efforts] : []
}

export function normalizeCatalog(input: unknown): ModelProvider[] | null {
  if (!Array.isArray(input) || input.length === 0) return null
  const result: ModelProvider[] = []
  for (const raw of input) {
    if (!asRecord(raw) || !isProviderId(raw.id) || typeof raw.name !== 'string' || !raw.name.trim()) continue
    if (!Array.isArray(raw.models)) continue
    const models: ModelDefinition[] = []
    for (const item of raw.models) {
      if (!asRecord(item) || typeof item.id !== 'string' || !item.id.trim() || typeof item.name !== 'string') continue
      if (typeof item.contextWindow !== 'number' || !Number.isFinite(item.contextWindow) || item.contextWindow <= 0) continue
      const efforts = Array.isArray(item.efforts)
        ? item.efforts.filter((effort, index, all): effort is ReasoningEffort => isEffort(effort) && all.indexOf(effort) === index)
        : []
      if (efforts.length === 0) continue
      const defaultEffort = isEffort(item.defaultEffort) && efforts.includes(item.defaultEffort)
        ? item.defaultEffort
        : efforts[0]
      const model: ModelDefinition = {
        id: item.id,
        name: item.name,
        contextWindow: item.contextWindow,
        efforts,
        defaultEffort,
      }
      if (typeof item.description === 'string' && item.description.trim()) model.description = item.description
      models.push(model)
    }
    const caps = asRecord(raw.capabilities) ? raw.capabilities : {}
    result.push({
      id: raw.id,
      name: raw.name,
      models,
      capabilities: {
        web: caps.web === 'deepseek' ? 'deepseek' : 'public',
        speech: caps.speech === true,
        balance: caps.balance === true,
        usage: caps.usage === true,
      },
    })
  }
  return result.length > 0 ? result : null
}

export function loadCatalog(): { catalog: ModelProvider[]; catalogFallback: boolean } {
  try {
    const catalog = normalizeCatalog(settings.providers())
    if (catalog) return { catalog, catalogFallback: false }
  } catch {
    // The host bridge may still expose the previous single-provider catalog.
  }
  return { catalog: FALLBACK_CATALOG, catalogFallback: true }
}

export function draftFromData(data: SettingsData): ModelDraft {
  return {
    routes: cloneRoutes(data.routes),
    threshold: String(data.compactionPercent),
    subagentConcurrency: normalizeSubagentConcurrency(data.subagentConcurrency),
  }
}

export function baselineFromData(data: SettingsData): ModelBaseline {
  return {
    routes: cloneRoutes(data.routes),
    compactionPercent: data.compactionPercent,
    subagentConcurrency: normalizeSubagentConcurrency(data.subagentConcurrency),
  }
}

export type { ModelDefinition, ModelProvider, ModelPurpose, ModelRoute, ReasoningEffort }
