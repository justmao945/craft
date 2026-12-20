import { ArrowUp, LoaderCircle, Play, Plus, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import { AppBadge } from './AppBadge'
import type { AppBadgeIcon } from './AppBadge'
import type { Translator } from '../shared/i18n'
import type { VoiceState } from '../app/useVoice'
import { ActionGrid } from './workViews'
import type { ActionEntry } from './workViews'

/** A work the text being typed would open, offered above the composer before anything is sent. */
type MatchEntry = { key: string; Icon: AppBadgeIcon; tone: string; name: string; hint: string; run: () => void }

/** An App shortcut in the Apps panel grid. */
export type PlusAppEntry = { key: string; icon: AppBadgeIcon; tone: string; name: string; run: () => void }
export type ComposerPanel = 'plus' | 'apps' | null

/** Four rounded App tiles drawn in the same hand as the neighbouring + (same stroke, round joins);
 *  one step smaller, because a filled grid reads heavier than a bare cross at equal size. */
function AppsGlyph() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true">
    <rect width="7" height="7" x="3" y="3" rx="2" />
    <rect width="7" height="7" x="14" y="3" rx="2" />
    <rect width="7" height="7" x="3" y="14" rx="2" />
    <rect width="7" height="7" x="14" y="14" rx="2" />
  </svg>
}

/** The composer and what sits above it: typed-work matches, the Plus tools panel, the Apps panel,
 *  voice status and attachment. The leading + opens tools (photo, camera, voice); the trailing
 *  button stops a run, sends non-empty input, keeps voice controls while recording, and opens Apps
 *  when input is blank. A ring around + fills as context approaches its compaction trigger. */
export function Composer({ input, onInput, onSend, busy, onStop, placeholder, tips, panel, onPanel, voice, onVoice, pendingImage, onPickImage, onRemoveImage, matches, plusEntries, appEntries, contextPercent, composerRef, imageInputRef, t }: {
  input: string
  onInput: (value: string) => void
  onSend: (event: FormEvent) => void
  busy: boolean
  onStop: () => void
  placeholder: string
  /** Hints that take turns as the placeholder while the input is empty. */
  tips: readonly string[]
  panel: ComposerPanel
  onPanel: (panel: ComposerPanel) => void
  voice: VoiceState
  /** Starts a recording, or ends the one in progress. */
  onVoice: () => void
  pendingImage?: string
  onPickImage: (file: File | undefined) => void
  onRemoveImage: () => void
  matches: MatchEntry[]
  plusEntries: ActionEntry[]
  appEntries: PlusAppEntry[]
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
    {matches.length > 0 && <div className="match-list" aria-label={t('match.title')}>
      {matches.map(({ key, Icon, tone, name, hint, run }) => <button className="match" key={key} onClick={() => { onInput(''); run() }}>
        <AppBadge icon={Icon} tone={tone} size={34} />
        <span><strong>{name}</strong><small>{hint}</small></span>
        <Play size={14} fill="currentColor" />
      </button>)}
    </div>}
    {panel !== null && <>
      <button className="plus-dismiss" aria-label={t('menu.close')} onClick={() => onPanel(null)} />
      {panel === 'plus'
        ? <section className="plus-panel" role="dialog" aria-label={t('composer.plus')}>
          <ActionGrid entries={plusEntries} onPick={() => onPanel(null)} />
        </section>
        : <section className="plus-panel apps-panel" role="dialog" aria-label={t('composer.apps')}>
          {appEntries.length > 0
            ? <div className="apps-scroll">
              <div className="panel-grid">
                {appEntries.map(({ key, icon, tone, name, run }) => <button className="panel-cell" key={key} onClick={() => { onPanel(null); run() }}>
                  <AppBadge icon={icon} tone={tone} size={46} />
                  <span>{name}</span>
                </button>)}
              </div>
            </div>
            : <p className="plus-empty">{t('apps.empty')}</p>}
        </section>}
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
      <button type="button" className={`composer-plus ${panel === 'plus' ? 'active' : ''}`}
        aria-label={t('composer.plus')}
        aria-expanded={panel === 'plus'}
        aria-haspopup="dialog"
        disabled={voice !== 'idle'}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => onPanel(panel === 'plus' ? null : 'plus')}>
        {contextPercent !== undefined && voice === 'idle' && <svg className="context-ring" viewBox="0 0 38 38" aria-hidden="true">
          <circle className="context-ring-track" cx="19" cy="19" r="17" />
          <circle className="context-ring-value" cx="19" cy="19" r="17" pathLength="100"
            strokeDasharray={`${Math.min(100, contextPercent)} 100`} />
        </svg>}
        <Plus size={21} strokeWidth={2.2} />
      </button>
      <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden
        onChange={(event) => { onPickImage(event.target.files?.[0] ?? undefined); event.target.value = '' }} />
      {/* The hint is an overlay, not the textarea placeholder: a long tip must never wrap or
       *  raise the composer, so it stays one clipped line regardless of its length. */}
      <span className="composer-input">
        {!input && <span className="composer-hint" aria-hidden>{hint}</span>}
        <textarea ref={composerRef} aria-label={placeholder} value={input} rows={1}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={(event) => { onInput(event.target.value); onPanel(null) }}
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
            : <button className={`send-button apps-button ${panel === 'apps' ? 'active' : ''}`} aria-label={t('composer.apps')}
              aria-expanded={panel === 'apps'} aria-haspopup="dialog" type="button"
              onPointerDown={(event) => event.preventDefault()} onClick={() => onPanel(panel === 'apps' ? null : 'apps')}><AppsGlyph /></button>}
    </form>
  </div>
}
