import { useRef, useState } from 'react'
import { fetchSpeech } from './speech'

/** Assistant replies read aloud with DeepSeek TTS. */
export function useVoice({ apiKey, showError }: {
  apiKey: string
  showError: (error: unknown) => void
}) {
  /** Assistant message being read aloud, and the one whose speech is being synthesized. */
  const [speakingId, setSpeakingId] = useState<string>()
  const [speechBusyId, setSpeechBusyId] = useState<string>()
  const audioRef = useRef<HTMLAudioElement | undefined>(undefined)

  /** Reads an assistant reply aloud with DeepSeek TTS; a second tap stops the playback. */
  const toggleSpeech = async (id: string, text: string) => {
    audioRef.current?.pause()
    audioRef.current = undefined
    setSpeakingId(undefined)
    if (speakingId === id || speechBusyId) return
    setSpeechBusyId(id)
    try {
      const url = await fetchSpeech(text, apiKey)
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onended = () => { setSpeakingId(undefined); audioRef.current = undefined; URL.revokeObjectURL(url) }
      setSpeakingId(id)
      await audio.play()
    } catch (error) {
      setSpeakingId(undefined)
      showError(error)
    } finally {
      setSpeechBusyId(undefined)
    }
  }

  return { speakingId, speechBusyId, toggleSpeech }
}
