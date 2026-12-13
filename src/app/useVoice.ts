import { useEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { Translator } from '../shared/i18n'
import { fetchSpeech, fetchTranscript, VoiceRecorder } from '../platform/speech'

/** Voice input: idle, a clip being recorded, or a clip being transcribed into the composer. */
export type VoiceState = 'idle' | 'recording' | 'transcribing'

/** Speech in the conversation screen: assistant replies read aloud (DeepSeek TTS) and voice input
 *  transcribed into the composer (DeepSeek ASR). The recorder ends itself at its length limit. */
export function useVoice({ apiKey, composerRef, setInput, setPlusOpen, notice, showError, t }: {
  apiKey: string
  composerRef: RefObject<HTMLTextAreaElement | null>
  setInput: Dispatch<SetStateAction<string>>
  setPlusOpen: (open: boolean) => void
  /** A localized toast, for outcomes that are not errors (denied permission, silence). */
  notice: (text: string) => void
  showError: (error: unknown) => void
  t: Translator
}) {
  /** Assistant message being read aloud, and the one whose speech is being synthesized. */
  const [speakingId, setSpeakingId] = useState<string>()
  const [speechBusyId, setSpeechBusyId] = useState<string>()
  const [voice, setVoice] = useState<VoiceState>('idle')
  const audioRef = useRef<HTMLAudioElement | undefined>(undefined)
  const recorderRef = useRef<VoiceRecorder | undefined>(undefined)
  /** Ends the recording in progress; in a ref so the recorder's own length limit reaches the latest one. */
  const stopVoiceRef = useRef<() => void>(() => {})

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

  /** Opens the microphone for DeepSeek ASR. */
  const startVoice = async () => {
    if (recorderRef.current) return
    setPlusOpen(false)
    composerRef.current?.blur()
    try {
      recorderRef.current = await VoiceRecorder.start(() => stopVoiceRef.current())
      setVoice('recording')
    } catch (error) {
      notice(t(error instanceof DOMException && error.name === 'NotFoundError' ? 'voice.missing' : 'voice.denied'))
    }
  }

  /** Ends the recording and puts the transcript into the composer, after what is typed there. */
  const stopVoice = async () => {
    const recorder = recorderRef.current
    recorderRef.current = undefined
    if (!recorder) return
    setVoice('transcribing')
    try {
      const clip = await recorder.stop()
      if (!clip) {
        notice(t('voice.tooShort'))
        return
      }
      const text = await fetchTranscript(clip, apiKey)
      if (!text) {
        notice(t('voice.empty'))
        return
      }
      setInput((current) => current ? `${current} ${text}` : text)
      requestAnimationFrame(() => composerRef.current?.focus())
    } catch (error) {
      showError(error)
    } finally {
      setVoice('idle')
    }
  }
  useEffect(() => { stopVoiceRef.current = stopVoice })

  return { voice, speakingId, speechBusyId, toggleSpeech, startVoice, stopVoice }
}
