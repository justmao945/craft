import { DEEPSEEK_API_ORIGIN } from './native/craft'

/**
 * DeepSeek TTS (POST /v1/tools/tts): one reply becomes one WAV blob URL, played by the caller.
 * Markdown is filtered server-side; text is capped at the documented 10,000 billed characters.
 */
export async function fetchSpeech(text: string, apiKey: string): Promise<string> {
  const response = await fetch(`${DEEPSEEK_API_ORIGIN}/v1/tools/tts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, 10_000), voice_id: 'stella', format: 'wav' }),
  })
  if (!response.ok) {
    let message = `Speech request failed (${response.status})`
    try {
      const body = await response.json() as { error?: { message?: string } }
      if (body.error?.message) message = body.error.message
    } catch { /* the status line already says what failed */ }
    throw new Error(message)
  }
  return URL.createObjectURL(await response.blob())
}
