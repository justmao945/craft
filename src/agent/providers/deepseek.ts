import { CapacitorHttp } from '@capacitor/core'
import { z } from 'zod'
import { ModelErrorSchema } from '../../shared/modelError.ts'
import { providerInfo } from '../../shared/providers.ts'
import type { AgentConfig } from '../../shared/types'
import type { ContentPart, ModelMessage } from '../context'
import { CONNECT_TIMEOUT_MS, NetworkError, TOOL_READ_TIMEOUT_MS, withNetworkRetry } from '../network.ts'
import type { NetworkRetryHooks } from '../network.ts'
import { clampWebCount, shapeWebPage, shapeWebSearchResults } from '../toolOutput.ts'
import { CHAT_COMPAT } from './compat.ts'
import { decodeBase64, parseImageDataUrl } from './image.ts'
import type { ProviderAdapter, SpeechAccess, ToolList, WebAccess } from './types'
import { buildChatBody } from './wire.ts'

/** DeepSeek's full suite: Chat Completions, Search/Fetch, speech, Files-based image upload and balance. */

const info = providerInfo('deepseek')
const origin = new URL(info.baseUrl).origin
const THIRTY_DAYS_SECONDS = 2_592_000

const FileObjectSchema = z.object({ id: z.string().regex(/^file-api-/) })
const SearchResponseSchema = z.object({
  results: z.array(z.object({
    title: z.string().default(''),
    url: z.string(),
    snippet: z.string().default(''),
    summary: z.string().default(''),
    content: z.string().default(''),
    site_name: z.string().nullish(),
    date: z.string().nullish(),
  })),
})
const FetchResponseSchema = z.object({ title: z.string().default(''), content: z.string().default('') })
const TranscriptSchema = z.object({ text: z.string().default('') })

function jsonPayload(data: unknown): unknown {
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data)
  } catch {
    return undefined
  }
}

/** Bearer JSON POST on the native stack. A transport failure is retried through `retry`. */
async function call(apiKey: string, path: string, data: Record<string, unknown>, retry: NetworkRetryHooks): Promise<unknown> {
  const response = await withNetworkRetry(() => CapacitorHttp.post({
    url: `${origin}${path}`,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    data,
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: TOOL_READ_TIMEOUT_MS,
  }).catch((error: unknown) => { throw new NetworkError(error instanceof Error ? error.message : String(error)) }), retry)
  if (response.status < 200 || response.status >= 300) {
    const apiError = ModelErrorSchema.safeParse(jsonPayload(response.data))
    throw new Error(apiError.success ? apiError.data.error.message : `DeepSeek tool request failed (${response.status})`)
  }
  return jsonPayload(response.data)
}

const web: WebAccess = {
  /** Concise search results: at most 6, capped summaries, short excerpts only when requested. */
  async search(apiKey, query, count, needContent, retry) {
    const payload = SearchResponseSchema.parse(await call(apiKey, '/v1/tools/search', {
      query, count: clampWebCount(count), need_content: needContent,
    }, retry))
    return shapeWebSearchResults(payload.results, needContent)
  },
  /** One page as Markdown, capped at 6000 characters. */
  async read(apiKey, url, retry) {
    const page = FetchResponseSchema.parse(await call(apiKey, '/v1/tools/fetch', { url }, retry))
    return shapeWebPage(page.title, page.content)
  },
}

async function speechError(response: Response): Promise<string> {
  const fallback = `Speech request failed (${response.status})`
  try {
    const parsed = ModelErrorSchema.safeParse(await response.json())
    return parsed.success ? parsed.data.error.message : fallback
  } catch {
    return fallback
  }
}

const speech: SpeechAccess = {
  /** Markdown is filtered server-side; text is capped at the documented 10,000 billed characters. */
  async fetchSpeech(text, apiKey) {
    const response = await fetch(`${origin}/v1/tools/tts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 10_000), voice_id: 'stella', format: 'wav' }),
    })
    if (!response.ok) throw new Error(await speechError(response))
    return URL.createObjectURL(await response.blob())
  },
  /** One whole WAV clip, multipart-uploaded; recognition is not streamed. */
  async fetchTranscript(audio, apiKey) {
    const form = new FormData()
    form.append('file', audio, 'recording.wav')
    const response = await fetch(`${origin}/v1/tools/asr`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    })
    if (!response.ok) throw new Error(await speechError(response))
    return TranscriptSchema.parse(await response.json()).text.trim()
  },
}

async function uploadImage(config: AgentConfig, dataUrl: string): Promise<ContentPart> {
  const parsed = parseImageDataUrl(dataUrl)
  const endpoint = new URL(info.baseUrl)
  if (endpoint.protocol !== 'https:') throw new Error('Model endpoint must use HTTPS')
  if (!endpoint.pathname.endsWith('/chat/completions')) throw new Error('Model endpoint cannot derive the Files API URL')
  endpoint.pathname = `${endpoint.pathname.slice(0, -'/chat/completions'.length)}/files`
  endpoint.search = ''
  const bytes = decodeBase64(parsed.base64)
  const form = new FormData()
  form.append('purpose', 'user_data')
  form.append('expires_after[anchor]', 'created_at')
  form.append('expires_after[seconds]', String(THIRTY_DAYS_SECONDS))
  form.append('file', new Blob([bytes], { type: parsed.mime }), `craft-${Date.now()}.${parsed.extension}`)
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

export const deepseekProvider: ProviderAdapter = {
  info,
  web,
  speech,
  chatHeaders() {
    return {}
  },
  chatBody(config, messages: ModelMessage[], activeTools: ToolList, plan?: string) {
    return buildChatBody({ compat: CHAT_COMPAT.deepseek, config, messages, activeTools, plan })
  },
  uploadImage,
}
