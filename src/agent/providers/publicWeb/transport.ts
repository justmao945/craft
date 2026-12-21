import { CapacitorHttp } from '@capacitor/core'
import { ModelErrorSchema } from '../../../shared/modelError.ts'
import { NetworkError } from '../../network.ts'

/** Search requests answer in seconds; this bounds a single engine request. */
export const SEARCH_READ_TIMEOUT_MS = 20_000

export function jsonPayload(data: unknown): unknown {
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data)
  } catch {
    return undefined
  }
}

export function responseErrorMessage(data: unknown, fallback: string): string {
  const payload = jsonPayload(data)
  const apiError = ModelErrorSchema.safeParse(payload)
  if (apiError.success) return apiError.data.error.message
  if (payload && typeof payload === 'object' && 'message' in payload && typeof payload.message === 'string') {
    return payload.message
  }
  return fallback
}

export interface TextResponse {
  status: number
  data: unknown
  headers?: unknown
}

export async function postText(options: {
  url: string
  headers: Record<string, string>
  data: unknown
  connectTimeout: number
  readTimeout: number
}): Promise<TextResponse> {
  return CapacitorHttp.post({ ...options, responseType: 'text' }).catch((error: unknown) => {
    throw new NetworkError(error instanceof Error ? error.message : String(error))
  })
}

export async function getText(options: {
  url: string
  headers: Record<string, string>
  connectTimeout: number
  readTimeout: number
}): Promise<TextResponse> {
  return CapacitorHttp.get({ ...options, responseType: 'text' }).catch((error: unknown) => {
    throw new NetworkError(error instanceof Error ? error.message : String(error))
  })
}
