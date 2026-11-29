import { BookOpen, Check, ChevronRight, Lightbulb, LoaderCircle, NotebookPen, Rocket, Square, Volume2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Fragment } from 'react'
import type { RefObject } from 'react'
import type { Conversation } from '../conversations'
import { appearanceOf, giftStatus, statusText } from '../giftLabels'
import type { MessageKey, Translator } from '../i18n'
import type { Gift } from '../types'
import { Markdown } from './Markdown'
import { CraftMark, WorkCard } from './workBits'

type SuggestionKey = 'suggestion.think' | 'suggestion.explain' | 'suggestion.write'
type Suggestion = { icon: LucideIcon; key: SuggestionKey; prompt: MessageKey }

const generalSuggestions: readonly Suggestion[] = [
  { icon: Lightbulb, key: 'suggestion.think', prompt: 'suggestion.think.prompt' },
  { icon: BookOpen, key: 'suggestion.explain', prompt: 'suggestion.explain.prompt' },
  { icon: NotebookPen, key: 'suggestion.write', prompt: 'suggestion.write.prompt' },
] as const

const MESSAGE_TIME_GAP_MS = 5 * 60 * 1000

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

/** The conversation on screen: the welcome screen with its suggestions while it is empty, then the
 *  messages, work cards, live agent text and the card that asks for a destructive confirmation. */
export function ConversationView({ active, gifts, locale, speakingId, speechBusyId, onToggleSpeech, onRunGift, onSuggestion, atBottom, onScrollToLatest, conversationRef, onScroll, t }: {
  active: Conversation
  gifts: Gift[]
  locale: string
  speakingId?: string
  speechBusyId?: string
  onToggleSpeech: (id: string, text: string) => void
  onRunGift: (gift: Gift) => void
  /** A welcome suggestion was picked; its prompt goes into the composer. */
  onSuggestion: (prompt: string) => void
  atBottom: boolean
  onScrollToLatest: () => void
  conversationRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
  t: Translator
}) {
  const isWelcome = active.messages.length === 0 && !active.status
  return <section className="conversation-wrap">
    <div ref={conversationRef} className={`conversation ${isWelcome ? 'welcome-conversation' : ''}`} onScroll={onScroll}>
      {isWelcome ? <div className="welcome">
        <CraftMark size="large" />
        <h1>{t('welcome.generalTitle')}</h1>
        <p>{t('welcome.generalSubtitle')}</p>
        <p className="suggestion-label">{t('welcome.generalSuggestions')}</p>
        <div className="suggestion-list">
          {generalSuggestions.map(({ key, icon: Icon, prompt }) => <button className="suggestion" key={key} onClick={() => onSuggestion(t(prompt))}>
            <span className="suggestion-icon"><Icon size={19} /></span><span><strong>{t(`${key}.title`)}</strong><small>{t(`${key}.subtitle`)}</small></span><ChevronRight size={17} />
          </button>)}
        </div>
      </div> : <div className="message-list">
        {active.messages.map((message, index) => {
          const previous = active.messages[index - 1]
          const timestamp = showMessageTime(message.createdAt, previous?.createdAt)
            ? <time className="message-time" dateTime={new Date(message.createdAt).toISOString()}>{formatMessageTime(message.createdAt, locale)}</time>
            : undefined
          if (message.role === 'work') {
            const gift = gifts.find((candidate) => candidate.id === message.giftId)
            // A deleted Gift leaves no card behind.
            if (!gift) return null
            const { Icon, tone } = appearanceOf(gift, gifts)
            return <Fragment key={message.id}>{timestamp}<WorkCard icon={Icon} tone={tone} name={gift.name} status={giftStatus(gift, t, locale)} onOpen={() => onRunGift(gift)} openLabel={t('work.open')} /></Fragment>
          }
          return <Fragment key={message.id}>{timestamp}<article className={`message ${message.role}`}>
            {message.role === 'assistant' && <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong></div>}
            {message.role === 'user'
              ? <div className="message-content">{message.image && <img className="message-image" src={message.image} alt={t('composer.attachment')} />}{message.text}</div>
              : <>
                <Markdown text={message.text} />
                <div className="message-actions">
                  {message.durationMs !== undefined && <span className="message-duration">{t('chat.replyDuration', { seconds: formatReplyDuration(message.durationMs) })}</span>}
                  <button className={`speak-button ${speakingId === message.id ? 'active' : ''}`} aria-label={t(speakingId === message.id ? 'tts.stop' : 'tts.read')}
                    onClick={() => onToggleSpeech(message.id, message.text)}>
                    {speechBusyId === message.id ? <LoaderCircle className="spin" size={14} /> : speakingId === message.id ? <Square size={13} /> : <Volume2 size={15} />}
                  </button>
                </div>
              </>}
          </article></Fragment>
        })}
        {active.liveText && <article className="message assistant">
          <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong></div>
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
