import { ArrowUp, LoaderCircle, Mic, Play, Plus, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import type { AppGlyphIcon } from './AppGlyph'
import { AppGlyph } from './AppGlyph'
import type { Translator } from '../shared/i18n'
import type { VoiceState } from '../app/useVoice'
import { ActionGrid } from './workViews'
import type { ActionEntry } from './workViews'

/** A work the text being typed would open, offered above the composer before anything is sent. */
export type MatchEntry = { key: string; Icon: AppGlyphIcon; tone: string; name: string; hint: string; run: () => void }

/** An App still alive behind the chat, one tap away from continuing where it stopped. */
export type RunningApp = { Icon: AppGlyphIcon; tone: string; name: string; resume: () => void; close: () => void }

/** The composer and what sits above it: typed-work matches, the plus panel (image and camera),
 * the voice status and the attachment. The trailing button stops the agent while one runs, sends
 * when there is something to send, and records voice input while the input is blank. A ring around
 * the leading circle fills as the context approaches its compaction trigger. */
export function Composer({ input, onInput, onSend, busy, onStop, placeholder, tips, plusOpen, onPlusOpen, voice, onVoice, pendingImage, onPickImage, onRemoveImage, matches, plusEntries, runningApp, contextPercent, composerRef, imageInputRef, t }: {
  input: string
  onInput: (value: string) => void
  onSend: (event: FormEvent) => void
  busy: boolean
  onStop: () => void
  placeholder: string
  /** Hints that take turns as the placeholder while the input is empty. */
  tips: readonly string[]
  plusOpen: boolean
  onPlusOpen: (open: boolean) => void
  voice: VoiceState
  /** Starts a recording, or ends the one in progress. */
  onVoice: () => void
  pendingImage?: string
  onPickImage: (file: File | undefined) => void
  onRemoveImage: () => void
  matches: MatchEntry[]
  plusEntries: ActionEntry[]
  /** The App the user swiped away from, kept alive for a one-tap return. */
  runningApp?: RunningApp
  /** 0-100: how much of the model context the conversation uses; absent before any usage. */
  contextPercent?: number
  composerRef: RefObject<HTMLTextAreaElement | null>
  imageInputRef: RefObject<HTMLInputElement | null>
  t: Translator
}) {
  const canSend = !!input.trim() || !!pendingImage
  // An empty, untouched composer advertises what Craft can do, slowly; typing, focusing or a
  // hidden page pins the quiet base hint so the rotation never competes for attention.
  const [tip, setTip] = useState(0)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (input || focused || tips.length < 2) return
    const timer = setInterval(() => {
      if (!document.hidden) setTip((current) => (current + 1) % tips.length)
    }, 30000)
    return () => clearInterval(timer)
  }, [input, focused, tips.length])
  const hint = input || focused || !tips.length ? placeholder : tips[tip % tips.length]
  return <div className="composer-area">
    {runningApp && <div className="running-app">
      <button className="match running-app-main" onClick={runningApp.resume}>
        <span className={`match-icon tone-${runningApp.tone}`}><AppGlyph icon={runningApp.Icon} size={18} /></span>
        <span><strong>{runningApp.name}</strong><small>{t('app.running')}</small></span>
        <Play size={14} fill="currentColor" />
      </button>
      <button type="button" className="running-app-close" aria-label={t('app.closeRunning')} onClick={runningApp.close}>
        <X size={14} />
      </button>
    </div>}
    {matches.length > 0 && <div className="match-list" aria-label={t('match.title')}>
      {matches.map(({ key, Icon, tone, name, hint, run }) => <button className="match" key={key} onClick={() => { onInput(''); run() }}>
        <span className={`match-icon tone-${tone}`}><AppGlyph icon={Icon} size={18} /></span>
        <span><strong>{name}</strong><small>{hint}</small></span>
        <Play size={14} fill="currentColor" />
      </button>)}
    </div>}
    {plusOpen && <>
      <button className="plus-dismiss" aria-label={t('menu.close')} onClick={() => onPlusOpen(false)} />
      <section className="plus-panel" role="dialog" aria-label={t('composer.plus')}>
        <ActionGrid entries={plusEntries} onPick={() => onPlusOpen(false)} />
      </section>
    </>}
    {voice !== 'idle' && <div className={`voice-status ${voice}`}>
      {voice === 'recording' ? <i className="voice-dot" /> : <LoaderCircle className="spin" size={15} />}
      <span>{t(voice === 'recording' ? 'voice.recording' : 'voice.transcribing')}</span>
    </div>}
    {pendingImage && <div className="attachment">
      <img src={pendingImage} alt={t('composer.attachment')} />
      <button aria-label={t('composer.removeAttachment')} onClick={onRemoveImage}><X size={14} /></button>
    </div>}
    <form className="composer" onSubmit={onSend}>
      <button type="button" className={`composer-plus ${plusOpen ? 'active' : ''} ${voice === 'recording' ? 'recording' : ''}`}
        aria-label={t(voice === 'recording' ? 'voice.stop' : 'composer.plus')}
        aria-expanded={plusOpen}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => { if (voice === 'recording') onVoice(); else onPlusOpen(!plusOpen) }}>
        {contextPercent !== undefined && voice !== 'recording' && voice !== 'transcribing' && <svg className="context-ring" viewBox="0 0 38 38" aria-hidden="true">
          <circle className="context-ring-track" cx="19" cy="19" r="17" />
          <circle className="context-ring-value" cx="19" cy="19" r="17" pathLength="100"
            strokeDasharray={`${Math.min(100, contextPercent)} 100`} />
        </svg>}
        {voice === 'recording' ? <Mic size={20} /> : voice === 'transcribing' ? <LoaderCircle className="spin" size={20} /> : <Plus size={21} />}
      </button>
      <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden
        onChange={(event) => { onPickImage(event.target.files?.[0] ?? undefined); event.target.value = '' }} />
      {/* The hint is an overlay, not the textarea placeholder: a long tip must never wrap or
       *  raise the composer, so it stays one clipped line regardless of its length. */}
      <span className="composer-input">
        {!input && <span className="composer-hint" aria-hidden>{hint}</span>}
        <textarea ref={composerRef} aria-label={placeholder} value={input} rows={1}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={(event) => { onInput(event.target.value); onPlusOpen(false) }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }} />
      </span>
      {busy
        ? <button className="send-button stop" aria-label={t('chat.stop')} type="button" onClick={onStop}><Square size={17} /></button>
        : voice !== 'idle'
          ? <button className={`send-button ${voice === 'recording' ? 'recording' : ''}`} type="button" disabled={voice === 'transcribing'}
            aria-label={t(voice === 'recording' ? 'voice.stop' : 'voice.transcribing')} onClick={onVoice}>
            {voice === 'recording' ? <Square size={17} /> : <LoaderCircle className="spin" size={18} />}</button>
          : canSend
            ? <button className="send-button" aria-label={t('composer.send')} type="submit"><ArrowUp size={20} /></button>
            : <button className="send-button mic" aria-label={t('voice.input')} type="button"
              onPointerDown={(event) => event.preventDefault()} onClick={onVoice}><Mic size={20} /></button>}
    </form>
  </div>
}
