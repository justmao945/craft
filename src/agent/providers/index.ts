import { providerInfo } from '../../shared/providers.ts'
import type { ProviderId } from '../../shared/providers.ts'
import type { AgentConfig } from '../../shared/types'
import { deepseekProvider } from './deepseek.ts'
import { kimiCodeProvider } from './kimi.ts'
import { opencodeGoProvider } from './opencode.ts'
import type { ProviderAdapter } from './types'

const ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  deepseek: deepseekProvider,
  'opencode-go': opencodeGoProvider,
  'kimi-code': kimiCodeProvider,
}

/** The adapter for a conversation's configured provider. */
export function providerFor(config: Pick<AgentConfig, 'provider'>): ProviderAdapter {
  return ADAPTERS[providerInfo(config.provider).id]
}

export type { ProviderAdapter, SpeechAccess, ToolList, WebAccess } from './types'
