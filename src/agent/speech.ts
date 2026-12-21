import { providerInfo } from '../shared/providers'
import type { AgentConfig } from '../shared/types'
import { providerFor } from './providers'
import type { SpeechAccess } from './providers'

function speechFor(config: AgentConfig): SpeechAccess {
  const speech = providerFor(config).speech
  if (!speech) throw new Error(`${providerInfo(config.provider).name} does not provide speech services`)
  return speech
}

/** Synthesizes one reply through the configured provider's speech service. */
export function fetchSpeech(config: AgentConfig, text: string): Promise<string> {
  return speechFor(config).fetchSpeech(text, config.apiKey)
}

/** Transcribes one recorded clip through the configured provider's speech service. */
export function fetchTranscript(config: AgentConfig, audio: Blob): Promise<string> {
  return speechFor(config).fetchTranscript(audio, config.apiKey)
}
