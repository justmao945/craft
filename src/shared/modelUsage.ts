import { z } from 'zod'
import { ModelErrorSchema } from './modelError.ts'
import { providerInfo } from './providers.ts'
import type { ProviderId } from './providers.ts'

/** OpenCode Go account usage meters: 5-hour rolling, weekly and monthly limits. */
export type UsageLimitId = 'rolling' | 'weekly' | 'monthly'

export interface ModelUsageLimit {
  id: UsageLimitId
  status: 'ok' | 'rate-limited'
  /** Used share of the limit, 0-100. */
  percent: number
  /** ISO-8601 timestamp when this window resets. */
  resetsAt: string
}

export interface ModelUsage {
  limits: ModelUsageLimit[]
}

const LimitSchema = z.object({
  status: z.enum(['ok', 'rate-limited']),
  percent: z.number().min(0).max(100),
  resetsAt: z.string(),
})
const UsageResponseSchema = z.object({
  usage: z.object({
    rolling: LimitSchema,
    weekly: LimitSchema,
    monthly: LimitSchema,
  }),
})
const LIMIT_IDS: readonly UsageLimitId[] = ['rolling', 'weekly', 'monthly']

export function parseModelUsage(payload: unknown): ModelUsage {
  const parsed = UsageResponseSchema.safeParse(payload)
  if (!parsed.success) throw new Error('The provider returned invalid usage limits')
  return {
    limits: LIMIT_IDS.map((id) => ({ id, ...parsed.data.usage[id] })),
  }
}

/** Reads the account usage limits for a provider that exposes a usage endpoint. */
export async function fetchModelUsage(providerId: ProviderId, apiKey: string): Promise<ModelUsage> {
  const provider = providerInfo(providerId)
  if (!provider.capabilities.usage || !provider.usageUrl) {
    throw new Error(`${provider.name} does not report usage limits`)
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
  return parseModelUsage(await response.json())
}
