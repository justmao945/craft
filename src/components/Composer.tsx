import { ArrowUp, LoaderCircle, Play, Plus, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import type { DevelopmentProgress } from '../app/developmentProgress'
import { AppBadge } from './AppBadge'
import type { AppBadgeIcon } from './AppBadge'
import { ContextUsagePanel } from './ContextUsagePanel'
import { DevelopmentProgressPanel } from './DevelopmentProgressPanel'
import { ProgressRing } from './ProgressRing'
import type { Translator } from '../shared/i18n'
import type { ContextBreakdown } from '../shared/types'
import type { VoiceState } from '../app/useVoice'
import { ActionGrid } from './workViews'
import type { ActionEntry } from './workViews'

/** A work the text being typed would open, offered above the composer before anything is sent. */
type MatchEntry = { key: string; Icon: AppBadgeIcon; tone: string; name: string; hint: string; progress?: number; active?: boolean; run: () => void }

/** An App shortcut in the Apps panel grid. */
export type PlusAppEntry = {
  key: string
  icon: AppBadgeIcon
  tone: string
  name: string
  /** Only the Development App consumes these to animate its checklist. */
  progress?: number
  active?: boolean
  run: () => void
}
export type ComposerPanel = 'plus' | 'apps' | 'progress' | 'context' | null

/** Four rounded App tiles drawn in the same hand as the neighbouring + (same stroke, round joins);
 *  one step smaller, because a filled grid reads heavier than a bare cross at equal size. */
function AppsGlyph() {
  return <svg className="apps-glyph" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true">
    <rect width="7" height="7" x="3" y="3" rx="2" />
    <rect width="7" height="7" x="14" y="3" rx="2" />
    <rect width="7" height="7" x="3" y="14" rx="2" />
    <rect width="7" height="7" x="14" y="14" rx="2" />
  </svg>
}

const LONG_PRESS_MS = 450
const CONTEXT_RING_SIZE = 38
const APPS_RING_SIZE = 46

/** Long-press arbitration shared by both composer buttons: holding opens a sheet, a short tap
 *  keeps the button's normal click and never fires both actions. */
function useLongPress(action: () => void, delay = LONG_PRESS_MS) {
  const timer = useRef<number | undefined>(undefined)
  const reset = useRef<number | undefined>(undefined)
  const fired = useRef(false)
  const clear = () => {
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current)
      timer.current = undefined
    }
  }
  const start = () => {
    clear()
    window.clearTimeout(reset.current)
    fired.current = false
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      fired.current = true
      action()
    }, delay)
  }
  const finish = () => {
    clear()
    if (!fired.current) return
    // A touch long-press may not synthesize a click; release the suppression either way.
    window.clearTimeout(reset.current)
    reset.current = window.setTimeout(() => { fired.current = false }, 400)
  }
  const cancel = () => {
    clear()
    fired.current = false
  }
  const consume = () => {
    if (!fired.current) return false
    window.clearTimeout(reset.current)
    fired.current = false
    return true
  }
  useEffect(() => () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    if (reset.current !== undefined) window.clearTimeout(reset.current)
  }, [])
  return { start, finish, cancel, consume }
}

/** The composer and what sits above it: typed-work matches, the Plus tools panel, the Apps panel,
 *  the long-press development progress and context composition sheets, voice status and attachment.
 *  The leading + opens tools (photo, camera, voice) and a long press opens context composition;
 *  the trailing button stops a run, sends non-empty input, keeps voice controls while recording,
 *  and opens Apps when input is blank (long press opens development progress). */
export function Composer({ input, onInput, onSend, busy, onStop, placeholder, tips, panel, onPanel, voice, onVoice, pendingImage, onPickImage, onRemoveImage, matches, plusEntries, appEntries, development, onOpenDevelopment, contextPercent, contextBreakdown, contextWindowTokens, contextTriggerTokens, composerRef, imageInputRef, t }: {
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
  development: DevelopmentProgress
  onOpenDevelopment: (taskId: string) => void
  /** 0-100: how much of the model context the conversation uses; absent before any usage. */
  contextPercent?: number
  contextBreakdown?: ContextBreakdown
  contextWindowTokens: number
  contextTriggerTokens: number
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

  const plusPress = useLongPress(() => onPanel('context'))
  const appsPress = useLongPress(() => onPanel('progress'))
  const togglePlus = () => {
    if (plusPress.consume()) return
    onPanel(panel === 'plus' ? null : 'plus')
  }
  const toggleApps = () => {
    if (appsPress.consume()) return
    onPanel(panel === 'apps' ? null : 'apps')
  }
  const showAppsProgress = development.total > 0 || development.active

  return <div className="composer-area">
    {matches.length > 0 && <div className="match-list" aria-label={t('match.title')}>
      {matches.map(({ key, Icon, tone, name, hint, progress, active, run }) => <button className="match" key={key} onClick={() => { onInput(''); run() }}>
        <AppBadge icon={Icon} tone={tone} size={34} progress={progress} active={active} />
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
        : panel === 'apps'
          ? <section className="plus-panel apps-panel" role="dialog" aria-label={t('composer.apps')}>
            {appEntries.length > 0
              ? <div className="apps-scroll">
                <div className="panel-grid">
                  {appEntries.map(({ key, icon, tone, name, progress, active, run }) => <button className="panel-cell" key={key} onClick={run}>
                    <AppBadge icon={icon} tone={tone} size={46} progress={progress} active={active} />
                    <span>{name}</span>
                  </button>)}
                </div>
              </div>
              : <p className="plus-empty">{t('apps.empty')}</p>}
          </section>
          : panel === 'progress'
            ? <DevelopmentProgressPanel development={development} t={t} onOpen={onOpenDevelopment} />
            : <ContextUsagePanel breakdown={contextBreakdown} windowTokens={contextWindowTokens}
              triggerTokens={contextTriggerTokens} hasUsage={contextPercent !== undefined} t={t} />}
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
      <button type="button" className={`composer-plus ${panel === 'plus' || panel === 'context' ? 'active' : ''}`}
        aria-label={t('composer.plus')}
        aria-expanded={panel === 'plus' || panel === 'context'}
        aria-haspopup="dialog"
        title={t('composer.contextHint')}
        disabled={voice !== 'idle'}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          plusPress.start()
        }}
        onPointerUp={plusPress.finish}
        onPointerCancel={plusPress.cancel}
        onPointerLeave={plusPress.cancel}
        onContextMenu={(event) => event.preventDefault()}
        onClick={togglePlus}>
        {voice === 'idle' && (contextPercent !== undefined || busy) && <ProgressRing className="context-ring"
          size={CONTEXT_RING_SIZE}
          progress={contextPercent ?? 0}
          active={busy}
          indeterminate={contextPercent === undefined} />}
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
            : <button className={`send-button apps-button${panel === 'apps' || panel === 'progress' ? ' active' : ''}${showAppsProgress ? ' has-progress' : ''}${development.active ? ' is-developing' : ''}`}
              aria-label={t('composer.apps')}
              aria-expanded={panel === 'apps' || panel === 'progress'}
              aria-haspopup="dialog"
              title={t('composer.appsProgressHint')}
              type="button"
              onPointerDown={(event) => {
                if (event.button !== 0) return
                event.preventDefault()
                appsPress.start()
              }}
              onPointerUp={appsPress.finish}
              onPointerCancel={appsPress.cancel}
              onPointerLeave={appsPress.cancel}
              onContextMenu={(event) => event.preventDefault()}
              onClick={toggleApps}>
              {showAppsProgress && <ProgressRing className="apps-ring"
                size={APPS_RING_SIZE}
                progress={development.total > 0 ? development.percent : undefined}
                active={development.active}
                indeterminate={development.total === 0} />}
              <AppsGlyph />
            </button>}
    </form>
  </div>
}
