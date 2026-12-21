import type { AgentConfig } from '../shared/types'
import type { ContentPart } from './context'
import { providerFor } from './providers'
import { normalizeImageDataUrl } from './providers/image'

/** Normalizes one data-URL image (omp resize defaults), then converts it into the configured
 *  provider's attachment content part: DeepSeek Files upload or OpenCode inline image URL. */
export async function uploadImage(config: AgentConfig, dataUrl: string): Promise<ContentPart> {
  const normalized = await normalizeImageDataUrl(dataUrl)
  return providerFor(config).uploadImage(config, normalized)
}
