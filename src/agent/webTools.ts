import type { AgentConfig } from '../shared/types'
import type { NetworkRetryHooks } from './network'
import { providerFor } from './providers'

/** The agent's web access: dispatched to the configured provider's service or the keyless
 *  public stack when the provider has no search/fetch API of its own. */

export function webSearch(config: AgentConfig, query: string, count: number, needContent: boolean, retry: NetworkRetryHooks): Promise<unknown> {
  return providerFor(config).web.search(config.apiKey, query, count, needContent, retry)
}

export function readUrl(config: AgentConfig, url: string, retry: NetworkRetryHooks): Promise<unknown> {
  return providerFor(config).web.read(config.apiKey, url, retry)
}
