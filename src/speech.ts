import { DEEPSEEK_API_ORIGIN } from './native/craft'
import { ModelErrorSchema } from './agent/modelClient'

/** DeepSeek TTS: one reply becomes one WAV blob URL, played by the caller. Markdown is filtered
 *  server-side; text is capped at the documented 10,000 billed characters. */

/** The service's own error message when it sent one, else the status line. */
async function speechError(response: Response): Promise<string> {
  const fallback = `Speech request failed (${response.status})`
  try {
    const parsed = ModelErrorSchema.safeParse(await response.json())
    return parsed.success ? parsed.data.error.message : fallback
  } catch {
    return fallback
  }
}

export async function fetchSpeech(text: string, apiKey: string): Promise<string> {
  const response = await fetch(`${DEEPSEEK_API_ORIGIN}/v1/tools/tts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, 10_000), voice_id: 'stella', format: 'wav' }),
  })
  if (!response.ok) throw new Error(await speechError(response))
  return URL.createObjectURL(await response.blob())
}
