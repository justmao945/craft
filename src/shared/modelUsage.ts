import { z } from 'zod'
import { ModelErrorSchema } from './modelError.ts'
import { providerInfo } from './providers.ts'
import type { ProviderId } from './providers.ts'

/** Account usage meters shared by the Settings App: 5-hour rolling, weekly and monthly limits. */
export type UsageLimitId = 'rolling' | 'weekly' | 'monthly'

export interface ModelUsageLimit {
  id: UsageLimitId
  status: 'ok' | 'rate-limited'
  /** Used share of the limit, 0-100. */
  percent: number
  /** ISO-8601 timestamp when this window resets; Kimi may omit it for a window. */
  resetsAt?: string
}

export interface ModelUsage {
  limits: ModelUsageLimit[]
}

const OpenCodeLimitSchema = z.object({
  status: z.enum(['ok', 'rate-limited']),
  percent: z.number().min(0).max(100),
  resetsAt: z.string(),
})
const OpenCodeUsageSchema = z.object({
  usage: z.object({
    rolling: OpenCodeLimitSchema,
    weekly: OpenCodeLimitSchema,
    monthly: OpenCodeLimitSchema,
  }),
})
const OPENCODE_LIMIT_IDS: readonly UsageLimitId[] = ['rolling', 'weekly', 'monthly']

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

/** Kimi Code serves used_ratio as a finite 0-1 share; its client accepts numeric strings too. */
const KimiRatioSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value.trim()) : value),
  z.number().finite().min(0).max(1),
)
const KimiResetSchema = z.string()
  .refine((value) => {
    const reset = value.trim()
    return ISO_TIMESTAMP.test(reset) && Number.isFinite(Date.parse(reset))
  }, 'Invalid reset timestamp')
  .transform((value) => value.trim())
const KimiEntrySchema = z.object({
  used_ratio: KimiRatioSchema,
  reset_time: KimiResetSchema.nullish(),
})
const KimiUsageSchema = z.object({
  usages: z.object({
    limit_5h: KimiEntrySchema.nullish(),
    limit_7d: KimiEntrySchema.nullish(),
    limit_month_total: KimiEntrySchema.nullish(),
  }),
})

function invalidUsage(): Error {
  return new Error('The provider returned invalid usage limits')
}

function parseOpenCodeUsage(payload: unknown): ModelUsage {
  const parsed = OpenCodeUsageSchema.safeParse(payload)
  if (!parsed.success) throw invalidUsage()
  return {
    limits: OPENCODE_LIMIT_IDS.map((id) => ({ id, ...parsed.data.usage[id] })),
  }
}

function toUsageLimit(id: UsageLimitId, entry: z.infer<typeof KimiEntrySchema>): ModelUsageLimit {
  const ratio = entry.used_ratio
  return {
    id,
    status: ratio >= 1 ? 'rate-limited' : 'ok',
    // Round away decimal artifacts like 0.3 * 100 = 30.000000000000004.
    percent: Math.round(ratio * 10000) / 100,
    ...(typeof entry.reset_time === 'string' ? { resetsAt: entry.reset_time } : {}),
  }
}

function parseKimiUsage(payload: unknown): ModelUsage {
  const parsed = KimiUsageSchema.safeParse(payload)
  if (!parsed.success) throw invalidUsage()
  const usages = parsed.data.usages
  const limits: ModelUsageLimit[] = []
  if (usages.limit_5h) limits.push(toUsageLimit('rolling', usages.limit_5h))
  if (usages.limit_7d) limits.push(toUsageLimit('weekly', usages.limit_7d))
  if (usages.limit_month_total) limits.push(toUsageLimit('monthly', usages.limit_month_total))
  return { limits }
}

type UsageParser = (payload: unknown) => ModelUsage

const PARSERS: Partial<Record<ProviderId, UsageParser>> = {
  'opencode-go': parseOpenCodeUsage,
  'kimi-code': parseKimiUsage,
}

/** Parses the provider-specific account usage response into the shared limit shape. */
export function parseModelUsage(providerId: ProviderId, payload: unknown): ModelUsage {
  const parser = PARSERS[providerId]
  if (!parser) throw new Error(`${providerInfo(providerId).name} does not report usage limits`)
  return parser(payload)
}

/** Reads the account usage limits for a provider that exposes a CORS-enabled usage endpoint. */
export async function fetchModelUsage(providerId: ProviderId, apiKey: string): Promise<ModelUsage> {
  const provider = providerInfo(providerId)
  if (!provider.capabilities.usage || !provider.usageUrl) {
    throw new Error(`${provider.name} does not report usage limits`)
  }
  if (provider.usageTransport === 'native') {
    throw new Error(`${provider.name} usage limits require the native Settings bridge`)
  }
  if (!apiKey) throw new Error('Add an API key to see usage limits')
  const response = await fetch(provider.usageUrl, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    let message = `Usage request failed (${response.status})`
    try {
      const parsed = ModelErrorSchema.safeParse(await response.json())
      if (parsed.success) message = parsed.data.error.message
    } catch {
      // Keep the status line when the body is not the provider's JSON error shape.
    }
    throw new Error(message)
  }
  return parseModelUsage(providerId, await response.json())
}
