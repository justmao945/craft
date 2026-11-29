import { ArrowUp, LoaderCircle, Mic, Play, Plus, Square, X } from 'lucide-react'
import type { FormEvent, RefObject } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Translator } from '../i18n'
import type { VoiceState } from '../useVoice'
import { QuickGrid } from './workViews'
import type { QuickEntry } from './workViews'

/** A work the text being typed would open, offered above the composer before anything is sent. */
export type MatchEntry = { key: string; Icon: LucideIcon; tone: string; name: string; hint: string; run: () => void }

/** The composer and what sits above it: typed-work matches, the plus panel (image, camera and quick
 *  access), the voice status and the attachment. The trailing button stops the agent while one runs,
 *  sends when there is something to send, and records voice input while the input is blank. */
export function Composer({ input, onInput, onSend, busy, onStop, placeholder, plusOpen, onPlusOpen, voice, onVoice, pendingImage, onPickImage, onRemoveImage, matches, plusEntries, keptEntries, recentEntries, composerRef, imageInputRef, t }: {
  input: string
  onInput: (value: string) => void
  onSend: (event: FormEvent) => void
  busy: boolean
  onStop: () => void
  placeholder: string
  plusOpen: boolean
  onPlusOpen: (open: boolean) => void
  voice: VoiceState
  /** Starts a recording, or ends the one in progress. */
  onVoice: () => void
  pendingImage?: string
  onPickImage: (file: File | undefined) => void
  onRemoveImage: () => void
  matches: MatchEntry[]
  plusEntries: QuickEntry[]
  keptEntries: QuickEntry[]
  recentEntries: QuickEntry[]
  composerRef: RefObject<HTMLTextAreaElement | null>
  imageInputRef: RefObject<HTMLInputElement | null>
  t: Translator
}) {
  const canSend = !!input.trim() || !!pendingImage
  return <div className="composer-area">
    {matches.length > 0 && <div className="match-list" aria-label={t('match.title')}>
      {matches.map(({ key, Icon, tone, name, hint, run }) => <button className="match" key={key} onClick={() => { onInput(''); run() }}>
        <span className={`match-icon tone-${tone}`}><Icon size={18} /></span>
        <span><strong>{name}</strong><small>{hint}</small></span>
        <Play size={14} fill="currentColor" />
      </button>)}
    </div>}
    {plusOpen && <>
      <button className="plus-dismiss" aria-label={t('menu.close')} onClick={() => onPlusOpen(false)} />
      <section className="plus-panel" role="dialog" aria-label={t('composer.plus')}>
        <QuickGrid entries={plusEntries} onPick={() => onPlusOpen(false)} />
        {keptEntries.length > 0 && <div className="quick-group"><p className="quick-group-title">{t('quick.title')}</p><QuickGrid entries={keptEntries} onPick={() => onPlusOpen(false)} /></div>}
        {recentEntries.length > 0 && <div className="quick-group"><p className="quick-group-title">{t('quick.recent')}</p><QuickGrid entries={recentEntries} onPick={() => onPlusOpen(false)} /></div>}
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
        aria-label={t(voice === 'recording' ? 'voice.stop' : 'composer.plus')} aria-expanded={plusOpen}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => { if (voice === 'recording') onVoice(); else onPlusOpen(!plusOpen) }}>
        {voice === 'recording' ? <Mic size={20} /> : voice === 'transcribing' ? <LoaderCircle className="spin" size={20} /> : <Plus size={21} />}
      </button>
      <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden
        onChange={(event) => { onPickImage(event.target.files?.[0] ?? undefined); event.target.value = '' }} />
      <textarea ref={composerRef} aria-label={placeholder} value={input} rows={1}
        onChange={(event) => { onInput(event.target.value); onPlusOpen(false) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }
        }}
        placeholder={placeholder} />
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
