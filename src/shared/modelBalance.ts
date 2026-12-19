export const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'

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
