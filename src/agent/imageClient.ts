import { z } from 'zod'
import type { AgentConfig } from '../shared/types'
import type { ContentPart } from './context'
import { ModelErrorSchema } from '../shared/modelError'

const FileObjectSchema = z.object({ id: z.string().regex(/^file-api-/) })
const THIRTY_DAYS_SECONDS = 2_592_000

/** Upload once, then persist only the provider file id in model events / App JSONL. */
export async function uploadImage(config: AgentConfig, dataUrl: string): Promise<ContentPart> {
  const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl)
  if (!match) throw new Error('Image must be a JPEG, PNG, GIF or WebP data URL')
  const endpoint = new URL(config.baseUrl)
  if (endpoint.protocol !== 'https:') throw new Error('Model endpoint must use HTTPS')
  if (!endpoint.pathname.endsWith('/chat/completions')) throw new Error('Model endpoint cannot derive the Files API URL')
  endpoint.pathname = `${endpoint.pathname.slice(0, -'/chat/completions'.length)}/files`
  endpoint.search = ''
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  const extension = match[1] === 'image/jpeg' ? 'jpg' : match[1].slice('image/'.length)
  const form = new FormData()
  form.append('purpose', 'user_data')
  form.append('expires_after[anchor]', 'created_at')
  form.append('expires_after[seconds]', String(THIRTY_DAYS_SECONDS))
  form.append('file', new Blob([bytes], { type: match[1] }), `craft-${Date.now()}.${extension}`)
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: form,
  })
  const payload: unknown = await response.json()
  if (!response.ok) {
    const apiError = ModelErrorSchema.safeParse(payload)
    throw new Error(apiError.success ? apiError.data.error.message : `Image upload failed (${response.status})`)
  }
  return { type: 'file', file_id: FileObjectSchema.parse(payload).id }
}
