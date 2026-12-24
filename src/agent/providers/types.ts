import type { ProviderCatalogEntry } from '../../shared/providers'
import type { AgentConfig } from '../../shared/types'
import type { ContentPart, ModelMessage } from '../context'
import type { NetworkRetryHooks } from '../network'

/** The function tools a round offers, as sent to the provider. */
export type ToolList = readonly { type: string; function: { name: string; description: string; parameters: unknown } }[]

/** The search/read tool surface a provider exposes to the agent. */
export interface WebAccess {
  search(apiKey: string, query: string, count: number, needContent: boolean, retry: NetworkRetryHooks): Promise<unknown>
  read(apiKey: string, url: string, retry: NetworkRetryHooks): Promise<unknown>
}

/** Voice in and out; absent from providers without speech services. */
export interface SpeechAccess {
  fetchSpeech(text: string, apiKey: string): Promise<string>
  fetchTranscript(audio: Blob, apiKey: string): Promise<string>
}

/** One provider's wire behavior and optional services. */
export interface ProviderAdapter {
  readonly info: ProviderCatalogEntry
  readonly web: WebAccess
  readonly speech?: SpeechAccess
  /** Extra chat-stream headers (identity, session routing); Authorization is sent separately. */
  chatHeaders(sessionId: string): Record<string, string>
  /** OpenAI-compatible Chat Completions body for one round. */
  chatBody(config: AgentConfig, messages: ModelMessage[], activeTools: ToolList, plan?: string): unknown
  /** One image attachment as the provider accepts it in a user message. */
  uploadImage(config: AgentConfig, dataUrl: string): Promise<ContentPart>
}
