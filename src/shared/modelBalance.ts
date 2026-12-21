import { providerInfo } from './providers.ts'
import type { ProviderId } from './providers.ts'

/** The account's remaining balance, as the provider reports it. */
export interface ModelBalance {
  /** False when the account cannot make requests any more, even with a remainder. */
  available: boolean
  currency: string
  total: string
}

export function parseModelBalance(payload: unknown): ModelBalance {
  const value = payload as { is_available?: unknown; balance_infos?: Array<{ currency?: unknown; total_balance?: unknown }> } | null
  const info = value?.balance_infos?.[0]
  if (typeof value?.is_available !== 'boolean' || typeof info?.currency !== 'string' || typeof info.total_balance !== 'string') {
    throw new Error('The provider returned an invalid balance')
  }
  return { available: value.is_available, currency: info.currency, total: info.total_balance }
}

/** Reads the account balance for a provider that exposes a balance endpoint. */
export async function fetchModelBalance(providerId: ProviderId, apiKey: string): Promise<ModelBalance> {
  const provider = providerInfo(providerId)
  if (!provider.capabilities.balance || !provider.balanceUrl) {
    throw new Error(`${provider.name} does not report an account balance`)
  }
  if (!apiKey) throw new Error('Add an API key to see the balance')
  const response = await fetch(provider.balanceUrl, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Balance request failed (${response.status})`)
  return parseModelBalance(await response.json())
}
