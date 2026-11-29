import { z } from 'zod'
import { DEEPSEEK_API_ORIGIN } from './native/craft'
import { ModelErrorSchema } from './agent/modelClient'

/**
 * Voice in and out on DeepSeek's speech APIs, one bearer-authenticated request each:
 * - TTS (POST /v1/tools/tts): one reply becomes one WAV blob URL, played by the caller. Markdown is
 *   filtered server-side; text is capped at the documented 10,000 billed characters.
 * - ASR (POST /v1/tools/asr): one whole clip, multipart-uploaded as 16-bit PCM WAV, comes back as
 *   text. A clip lasts at most 120 s and 8 MiB; recognition is not streamed.
 */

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

const TranscriptSchema = z.object({ text: z.string().default('') })

/** Transcribes one recorded clip; '' when the service heard nothing. */
export async function fetchTranscript(audio: Blob, apiKey: string): Promise<string> {
  const form = new FormData()
  form.append('file', audio, 'recording.wav')
  const response = await fetch(`${DEEPSEEK_API_ORIGIN}/v1/tools/asr`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  })
  if (!response.ok) throw new Error(await speechError(response))
  return TranscriptSchema.parse(await response.json()).text.trim()
}

/** One of the sample rates the service reads; small enough that two minutes stay far below 8 MiB. */
const SAMPLE_RATE = 16_000
/** The recorder stops itself just before the service's 120 s limit. */
export const MAX_RECORDING_MS = 110_000
/** A shorter clip is a slip of the finger and is not sent. */
export const MIN_RECORDING_MS = 500

/**
 * The microphone as one WAV clip. `start` opens it (rejecting with the browser's error when the
 * permission is denied or no microphone exists); `stop` resolves with the clip, or undefined when
 * too little was captured. `onFull` receives the recorder when it reaches the length limit.
 */
export class VoiceRecorder {
  private readonly samples: Float32Array[] = []
  private context: AudioContext | undefined
  private stream: MediaStream | undefined
  private timer: number | undefined
  private startedAt = 0
  private sampleRate = SAMPLE_RATE

  private constructor(private readonly onFull: (recorder: VoiceRecorder) => void) {}

  static async start(onFull: (recorder: VoiceRecorder) => void): Promise<VoiceRecorder> {
    const recorder = new VoiceRecorder(onFull)
    await recorder.open()
    return recorder
  }

  private async open(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
    try {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE })
      this.context = context
      this.sampleRate = context.sampleRate
      if (context.state === 'suspended') await context.resume()
      // A script processor only runs while it reaches the output; the zero-gain link attaches it
      // without playing the microphone back.
      const processor = context.createScriptProcessor(4096, 1, 1)
      processor.onaudioprocess = (event) => { this.samples.push(new Float32Array(event.inputBuffer.getChannelData(0))) }
      const sink = context.createGain()
      sink.gain.value = 0
      context.createMediaStreamSource(this.stream).connect(processor)
      processor.connect(sink)
      sink.connect(context.destination)
      this.startedAt = performance.now()
      this.timer = window.setTimeout(() => this.onFull(this), MAX_RECORDING_MS)
    } catch (error) {
      await this.release()
      throw error
    }
  }

  async stop(): Promise<Blob | undefined> {
    const duration = performance.now() - this.startedAt
    const captured = { samples: this.samples, sampleRate: this.sampleRate }
    await this.release()
    if (duration < MIN_RECORDING_MS) return undefined
    return encodeWav(resample(merge(captured.samples), captured.sampleRate, SAMPLE_RATE), SAMPLE_RATE)
  }

  /** Ends the recording and throws away what was captured. */
  async cancel(): Promise<void> {
    await this.release()
  }

  private async release(): Promise<void> {
    window.clearTimeout(this.timer)
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = undefined
    await this.context?.close().catch(() => {})
    this.context = undefined
  }
}

function merge(chunks: Float32Array[]): Float32Array {
  const merged = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

/** Linear resampling, for a context that would not run at the wanted rate. */
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input
  const output = new Float32Array(Math.floor(input.length * to / from))
  for (let i = 0; i < output.length; i++) {
    const position = i * from / to
    const index = Math.floor(position)
    const current = input[index]
    output[i] = current + (input[Math.min(index + 1, input.length - 1)] - current) * (position - index)
  }
  return output
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  let offset = 44
  for (const sample of samples) {
    view.setInt16(offset, Math.max(-1, Math.min(1, sample)) * 0x7fff, true)
    offset += 2
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}
