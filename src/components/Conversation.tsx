import { BookOpen, Check, ChevronRight, Lightbulb, LoaderCircle, NotebookPen, Rocket, Square, Volume2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { Conversation } from '../app/conversations'
import { COMPACTION_DIVIDER_TEXT } from '../agent/context'
import { appearanceOf, appStatus, appTargets, statusText, workingLabel } from '../app/appPresentation'
import type { AppInfo, TokenUsage } from '../shared/types'
import type { MessageKey, Translator } from '../shared/i18n'
import { costParts, formatMoney } from '../shared/pricing'
import { Markdown } from './Markdown'
import { CraftMark, PlanCard, WorkCard } from './workViews'

type SuggestionKey = 'suggestion.think' | 'suggestion.explain' | 'suggestion.write'
type Suggestion = { icon: LucideIcon; key: SuggestionKey; prompt: MessageKey }

const generalSuggestions: readonly Suggestion[] = [
  { icon: Lightbulb, key: 'suggestion.think', prompt: 'suggestion.think.prompt' },
  { icon: BookOpen, key: 'suggestion.explain', prompt: 'suggestion.explain.prompt' },
  { icon: NotebookPen, key: 'suggestion.write', prompt: 'suggestion.write.prompt' },
] as const

const MESSAGE_TIME_GAP_MS = 5 * 60 * 1000

/** Known per-currency totals plus an explicit marker when some usage has no published price. */
function usageCostText(usage: TokenUsage, t: Translator): string | undefined {
  const parts = costParts(usage).map((money) => formatMoney(money.amount, money.currency))
  if (usage.costUnavailable) parts.push(t('chat.costUnavailable'))
  return parts.length ? parts.join(' · ') : undefined
}

/** How close to the top of the loaded history an upward scroll asks for the next older page. */
const OLDER_PAGE_DISTANCE = 200

/** Chat timestamps stay quiet during a continuous exchange and reopen after five minutes or a day boundary. */
function showMessageTime(createdAt: number, previousCreatedAt?: number): boolean {
  if (previousCreatedAt === undefined) return true
  return createdAt - previousCreatedAt >= MESSAGE_TIME_GAP_MS
    || new Date(createdAt).toDateString() !== new Date(previousCreatedAt).toDateString()
}

function formatMessageTime(createdAt: number, locale: string): string {
  const date = new Date(createdAt)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  return new Intl.DateTimeFormat(locale, sameDay
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

function formatReplyDuration(durationMs: number): string {
  const seconds = durationMs / 1000
  return seconds < 10 ? (Math.round(seconds * 10) / 10).toFixed(1) : String(Math.round(seconds))
}

/** The quiet divider where a compaction archived earlier messages; the archived count follows the marker. */
function CompactedDivider({ text, t }: { text: string; t: Translator }) {
  const archived = Number(text.slice(COMPACTION_DIVIDER_TEXT.length + 1))
  return <div className="compacted-divider" role="separator">
    {Number.isInteger(archived) && archived > 0 ? t('chat.compacted', { count: archived }) : t('chat.compactedPlain')}
  </div>
}

/** The conversation on screen: the welcome screen with its suggestions while it is empty, then the
 *  messages, work cards, live agent text and the card that asks for a destructive confirmation. */
export function ConversationView({ active, apps, locale, speechSupported, speakingId, speechBusyId, onToggleSpeech, onRunApp, sessionOf, onAppProgress, onSuggestion, atBottom, onScrollToLatest, conversationRef, onScroll, t }: {
  active: Conversation
  apps: AppInfo[]
  locale: string
  /** Whether the active provider has a speech service; hides read-aloud controls when it does not. */
  speechSupported: boolean
  speakingId?: string
  speechBusyId?: string
  onToggleSpeech: (id: string, text: string) => void
  onRunApp: (app: AppInfo) => void
  /** The work session of an App shown as a card, while the app remembers one. */
  sessionOf: (appId: string) => Conversation | undefined
  /** Opens an App's development progress from its card. */
  onAppProgress: (app: AppInfo) => void
  /** A welcome suggestion was picked; its prompt goes into the composer. */
  onSuggestion: (prompt: string) => void
  atBottom: boolean
  onScrollToLatest: () => void
  conversationRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
  t: Translator
}) {
  const isWelcome = active.messages.length === 0 && !active.status
  const loadingOlder = useRef(false)
  const pendingOlder = useRef<{ active: Conversation; height: number; firstId?: string } | null>(null)
  const lastScrollTop = useRef<number | null>(null)
  const lastViewportHeight = useRef<number | null>(null)
  const imageHeights = useRef(new WeakMap<Element, number>())

  /** A page loaded above adds exactly `scrollHeight - height` pixels, so shifting scrollTop by that
   *  keeps the text the reader was on in place. */
  const restoreOlderScroll = useCallback(() => {
    const finish = (attempt: number) => {
      const pending = pendingOlder.current
      const element = conversationRef.current
      if (!pending) return
      // The screen moved to another conversation mid-load: its position is none of this page's.
      if (pending.active !== active || !element) {
        pendingOlder.current = null
        loadingOlder.current = false
        return
      }
      // The prepended page reaches the DOM one commit after loadOlder resolves; wait for its height.
      if (element.scrollHeight === pending.height && attempt < 3) {
        requestAnimationFrame(() => finish(attempt + 1))
        return
      }
      pendingOlder.current = null
      loadingOlder.current = false
      // The reader's own scrolling during the load is kept; the page above shifts it by its height.
      element.scrollTop += element.scrollHeight - pending.height
      // Image sizes as of this restored frame: decoding that lands before the observer attaches
      // still counts as growth against this baseline instead of vanishing into it.
      element.querySelectorAll('img').forEach((image) => {
        imageHeights.current.set(image, image.getBoundingClientRect().height)
      })
    }
    finish(0)
  }, [active, conversationRef])

  // Safety net: a page that commits after the frame above is restored before it paints.
  useLayoutEffect(() => {
    const pending = pendingOlder.current
    if (pending && active.messages[0]?.id !== pending.firstId) restoreOlderScroll()
  })

  // The screen shows another conversation: its scroll position is a fresh reference point.
  useLayoutEffect(() => {
    lastScrollTop.current = null
    lastViewportHeight.current = null
  }, [active])

  // Images finish decoding after layout; one that grows above the viewport would otherwise push the
  // text being read down while the reader scrolls through older history.
  useEffect(() => {
    const element = conversationRef.current
    if (!element) return
    const observer = new ResizeObserver((entries) => {
      const container = conversationRef.current
      if (!container) return
      const viewportTop = container.getBoundingClientRect().top
      for (const entry of entries) {
        const image = entry.target
        const height = entry.contentRect.height
        const previous = imageHeights.current.get(image)
        imageHeights.current.set(image, height)
        if (previous === undefined || height === previous) continue
        if (image.getBoundingClientRect().top < viewportTop) container.scrollTop += height - previous
      }
    })
    element.querySelectorAll('img').forEach((image) => {
      // Measure before observing: an already decoded image was part of the height the position was
      // restored from, while one still loading reports its growth afterwards.
      if (!imageHeights.current.has(image)) imageHeights.current.set(image, image.getBoundingClientRect().height)
      observer.observe(image)
    })
    return () => observer.disconnect()
  }, [conversationRef, active.messages])

  const loadOlder = useCallback(async () => {
    const element = conversationRef.current
    if (!element || isWelcome || active.loadingOlder || loadingOlder.current) return
    if (!active.hasOlder || element.scrollHeight <= element.clientHeight + 1) return
    const height = element.scrollHeight
    loadingOlder.current = true
    pendingOlder.current = { active, height, firstId: active.messages[0]?.id }
    try {
      await active.loadOlder()
    } catch {
      pendingOlder.current = null
      loadingOlder.current = false
      return
    }
    const pending = pendingOlder.current
    if (!pending) return
    // Nothing older arrived: there is no prepend to restore around.
    if (!active.hasOlder && active.messages[0]?.id === pending.firstId) {
      pendingOlder.current = null
      loadingOlder.current = false
      return
    }
    requestAnimationFrame(() => restoreOlderScroll())
  }, [active, conversationRef, isWelcome, restoreOlderScroll])

  const onConversationScroll = () => {
    onScroll()
    const element = conversationRef.current
    if (!element) return
    const top = element.scrollTop
    const viewportHeight = element.clientHeight
    const previousHeight = lastViewportHeight.current
    const previous = lastScrollTop.current
    lastViewportHeight.current = viewportHeight
    lastScrollTop.current = top
    // A resize (keyboard, composer, rotation) can move scrollTop; only paginate on the reader's own
    // upward scrolling.
    if (previousHeight !== null && previousHeight !== viewportHeight) return
    if (previous === null || top > previous - 1 || top > OLDER_PAGE_DISTANCE) return
    if (isWelcome || !active.hasOlder || active.loadingOlder) return
    if (element.scrollHeight - top - element.clientHeight < 48) return
    void loadOlder()
  }

  const plan = <PlanCard items={active.todos} t={t} />
  return <section className="conversation-wrap">
    <div ref={conversationRef} className={`conversation ${isWelcome ? 'welcome-conversation' : ''}`} onScroll={onConversationScroll}>
      {isWelcome ? <div className="welcome">
        <CraftMark size="large" />
        <h1>{t('welcome.generalTitle')}</h1>
        <p>{t('welcome.generalSubtitle')}</p>
        {plan}
        <p className="suggestion-label">{t('welcome.generalSuggestions')}</p>
        <div className="suggestion-list">
          {generalSuggestions.map(({ key, icon: Icon, prompt }) => <button className="suggestion" key={key} onClick={() => onSuggestion(t(prompt))}>
            <span className="suggestion-icon"><Icon size={19} /></span><span><strong>{t(`${key}.title`)}</strong><small>{t(`${key}.subtitle`)}</small></span><ChevronRight size={17} />
          </button>)}
        </div>
      </div> : <div className="message-list">
        {plan}
        {(active.hasOlder || active.loadingOlder) && <div className="older-slot" aria-hidden="true">
          {active.loadingOlder
            ? <LoaderCircle className="spin" size={15} />
            : <span className="older-dots"><span /><span /><span /></span>}
        </div>}
        {active.messages.map((message, index) => {
          const previous = active.messages[index - 1]
          const timestamp = showMessageTime(message.createdAt, previous?.createdAt)
            ? <time className="message-time" dateTime={new Date(message.createdAt).toISOString()}>{formatMessageTime(message.createdAt, locale)}</time>
            : undefined
          if (message.role === 'status' && message.text.startsWith(COMPACTION_DIVIDER_TEXT)) {
            return <CompactedDivider key={message.id} text={message.text} t={t} />
          }
          if (message.role === 'work') {
            const app = apps.find((candidate) => candidate.id === message.appId)
            // A deleted App leaves no card behind.
            if (!app) return null
            const { Icon, tone } = appearanceOf(app, apps)
            const live = sessionOf(app.id)
            const target = appTargets(app, live)
            return <Fragment key={message.id}>{timestamp}<WorkCard icon={Icon} tone={tone} name={app.name} status={appStatus(app, t, locale)} working={live && workingLabel(live, t)}
              onOpen={target === 'progress' ? () => onAppProgress(app) : target === 'run' ? () => onRunApp(app) : undefined} /></Fragment>
          }
          const costText = message.usage ? usageCostText(message.usage, t) : undefined
          return <Fragment key={message.id}>{timestamp}<article className={`message ${message.role}`}>
            {message.role === 'assistant' && <div className="assistant-label"><CraftMark size="small" /><strong>{t('brand')}</strong></div>}
            {message.role === 'user'
              ? <div className="message-content">{message.image && <img className="message-image" src={message.image} alt={t('composer.attachment')} loading="lazy" decoding="async" />}{message.text}</div>
              : <>
                <Markdown text={message.text} />
                <div className="message-actions">
                  {message.durationMs !== undefined && <span className="message-duration">{t('chat.replyDuration', { seconds: formatReplyDuration(message.durationMs) })}</span>}
                  {message.usage && <span className="message-usage">{t('chat.cacheRate', {
                    percent: message.usage.input > 0 ? Math.min(100, Math.round(message.usage.cache / message.usage.input * 100)) : 0,
                  })}</span>}
                  {costText !== undefined && <span className="message-usage">{t('chat.cost', { cost: costText })}</span>}
                  {speechSupported && <button className={`speak-button ${speakingId === message.id ? 'active' : ''}`} aria-label={t(speakingId === message.id ? 'tts.stop' : 'tts.read')}
                    onClick={() => onToggleSpeech(message.id, message.text)}>
                    {speechBusyId === message.id ? <LoaderCircle className="spin" size={14} /> : speakingId === message.id ? <Square size={13} /> : <Volume2 size={15} />}
                  </button>}
                </div>
              </>}
          </article></Fragment>
        })}
        {active.liveText && <article className="message assistant">
          <div className="assistant-label"><CraftMark size="small" /><strong>{t('brand')}</strong></div>
          <Markdown text={active.liveText} />
        </article>}
        {active.status && <div className="working"><LoaderCircle className="spin" size={17} /><span>{statusText(active.status, t)}</span></div>}
        {active.confirmation && <div className="confirmation">
          <span className="confirmation-icon"><Rocket size={20} /></span>
          <div><strong>{active.confirmation.action}</strong><p>{t(`confirm.body.${active.confirmation.kind}`)}</p></div>
          <div className="confirmation-actions">
            <button onClick={() => active.resolveConfirmation(false)}>{t('confirm.cancel')}</button>
            <button className="primary-button" onClick={() => active.resolveConfirmation(true)}><Check size={16} />{t(`confirm.ok.${active.confirmation.kind}`)}</button>
          </div>
        </div>}
      </div>}
    </div>
    {!isWelcome && !atBottom && <button className="jump-latest" onClick={onScrollToLatest}>{t('chat.latest')}</button>}
  </section>
}
