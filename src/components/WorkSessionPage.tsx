import { Brain, ChevronDown, FileCode, FilePen, Files, Globe, Hammer, ListTodo, LoaderCircle, Rocket, Smartphone, Terminal, Users, X } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Conversation } from '../app/conversations'
import { appStatus, statusText } from '../app/appPresentation'
import { isMessageKey } from '../shared/i18n'
import type { Translator } from '../shared/i18n'
import type { ChatMessage, AppInfo, WorkStep } from '../shared/types'
import { Markdown } from './Markdown'
import { PageHeader } from './PageHeader'
import { PlanCard } from './workViews'
import './WorkSessionPage.css'

/** One item of the session's story in the order it happened: something said, or a step taken. */
type Entry = { key: string; at: number; message: ChatMessage } | { key: string; at: number; step: WorkStep }

const fileGlyphs = { list: Files, read: FileCode, write: FilePen, edit: FilePen }
const toolGlyphs = { build: Hammer, preview: Smartphone, todo: ListTodo, delegate: Users, web: Globe, craft: FileCode, publish: Rocket }

/** Minutes and seconds as on a clock, `2:05`. */
const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** A tool call at a glance: by what it did and, for a file, by which operation. */
function StepGlyph({ step }: { step: WorkStep }) {
  if (step.name === 'file') {
    const Glyph = fileGlyphs[String(step.args?.action)] ?? FileCode
    return <Glyph size={14} />
  }
  const Glyph = toolGlyphs[step.name ?? ''] ?? Terminal
  return <Glyph size={14} />
}

/** What a tool call was about, in words: the file, control, page or task it named. */
function toolTitle(step: WorkStep, t: Translator): string {
  const args = step.args
  const name = ['path', 'testId', 'text', 'label', 'query', 'url', 'task']
    .map((key) => args?.[key]).find((value): value is string => typeof value === 'string') ?? ''
  // A tool with actions has a word for each, such as reading a file or tapping a control.
  const key = args && isMessageKey(`step.${step.name}.${String(args.action)}`) ? `step.${step.name}.${String(args.action)}` : `step.${step.name}`
  return isMessageKey(key) ? t(key, { name }) : statusText(step.name ?? '', t)
}

/** A tool result for reading: pretty-printed while it is whole JSON, as it came once a cut broke it. */
function readable(result: string): { text: string; error: string } {
  try {
    const value = JSON.parse(result) as { error?: unknown }
    return { text: JSON.stringify(value, null, 2), error: typeof value.error === 'string' ? value.error : '' }
  } catch {
    return { text: result, error: '' }
  }
}

/** One item of the story. `live` is set on the step running now: the reasoning streamed so far. */
const Entry = memo(function Entry({ entry, live, t }: { entry: Entry; live?: string; t: Translator }) {
  const [open, setOpen] = useState(false)
  if ('message' in entry) {
    const { message } = entry
    if (message.role === 'user') return <li className="session-brief"><span>{t('session.brief')}</span><p>{message.text}</p></li>
    return <li className={`session-report${message.failed ? ' failed' : ''}`}>
      <span className="session-label">{message.failed ? <><X size={12} />{t('session.failed')}</> : t('session.report')}</span>
      <Markdown text={message.text} />
      {message.durationMs !== undefined && <small className="session-duration">{t('session.took', { time: clock(message.durationMs) })}</small>}
    </li>
  }
  const { step } = entry
  const running = live !== undefined
  const seconds = Math.max(1, Math.round(((step.doneAt ?? step.at) - step.at) / 1000))
  const subagent = step.subagent ? ' subagent' : ''
  if (step.kind === 'note') return <li className={`session-note${subagent}`}>{step.note && <Markdown text={step.note} />}</li>
  if (step.kind === 'round') {
    // The reasoning streams in open; once the round is over the line folds until it is tapped again.
    const text = running ? live : step.reasoning
    const expanded = !!text && (running || open)
    return <li className={`session-step round${running ? ' running' : ''}${subagent}`}>
      <button className="session-step-head" aria-expanded={expanded} disabled={!text} onClick={() => setOpen(!open)}>
        <span className="session-glyph">{running ? <LoaderCircle className="spin" size={14} /> : <Brain size={14} />}</span>
        <span className="session-step-copy">
          <strong>{t('session.round', { round: step.round ?? 0 })}{step.subagent && <em>{t('session.subagent')}</em>}</strong>
          <small>{running ? t('session.thinking') : text ? t('session.thought', { seconds }) : t('session.noThought')}</small>
        </span>
        {text && <ChevronDown size={15} className={expanded ? 'open' : ''} />}
      </button>
      {expanded && text && <pre className="session-step-body reasoning">{text}</pre>}
    </li>
  }
  // A failed call names its error on the line; the whole result stays one tap away.
  const result = step.result ? readable(step.result) : undefined
  return <li className={`session-step tool${running ? ' running' : step.ok === false ? ' failed' : ''}${subagent}`}>
    <button className="session-step-head" aria-expanded={!!result && open} disabled={!result} onClick={() => setOpen(!open)}>
      <span className="session-glyph">{running ? <LoaderCircle className="spin" size={14} /> : step.ok === false ? <X size={14} /> : <StepGlyph step={step} />}</span>
      <span className="session-step-copy">
        <strong>{toolTitle(step, t)}</strong>
        <small>{running ? '' : step.ok === false && result ? result.error : t('session.tookSeconds', { seconds })}</small>
      </span>
      {result && <ChevronDown size={15} className={open ? 'open' : ''} />}
    </button>
    {result && open && <pre className="session-step-body">{result.text}</pre>}
  </li>
})

/**
 * An App work session on its own page: its state and task plan on top, then the story of its runs,
 * each brief, every round of thinking and tool call with the model's text between them, and the
 * report. It follows a running session at its bottom; an idle one opens at its plan.
 */
export function WorkSessionPage({ conversation, app, locale, waitingConfirmation, onBack, onRun, t }: {
  conversation: Conversation
  app: AppInfo
  locale: string
  /** The assistant's chat is showing a question; a session inside a publish call is waiting for that answer. */
  waitingConfirmation: boolean
  onBack: () => void
  /** Runs the App's newest build; absent while it has none. */
  onRun?: () => void
  t: Translator
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  /** Whether the reader is at the bottom, where the steps of a running session arrive. */
  const pinned = useRef(conversation.busy)
  const busy = conversation.busy
  // The time a running session has been at it reads to the second.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [busy])

  const entries = useMemo(() => [
    ...conversation.steps.map((step) => ({ key: step.id, at: step.at, step })),
    ...conversation.messages.filter((message) => message.role === 'user' || message.role === 'assistant')
      .map((message) => ({ key: message.id, at: message.createdAt, message })),
  ].sort((a, b) => a.at - b.at), [conversation.steps, conversation.messages])

  const { todos } = conversation
  const done = todos.filter((item) => item.status === 'completed').length
  const percent = todos.length ? Math.round(done / todos.length * 100) : 0

  // A publish call spans the question and the release: with a question showing in the chat, that is its wait.
  const last = conversation.steps.at(-1)
  const waiting = busy && waitingConfirmation && last?.kind === 'tool' && last.name === 'publish' && last.doneAt === undefined
  let lastRun: ChatMessage | undefined
  for (let index = conversation.messages.length - 1; index >= 0; index--) {
    const message = conversation.messages[index]
    if (message.role === 'assistant') {
      lastRun = message
      break
    }
  }
  const state = waiting ? t('status.awaitingConfirm')
    : busy ? statusText(conversation.status, t) || t('session.running')
      : conversation.queued ? t('session.queued', { count: conversation.queued })
        : t('session.idle')
  const elapsed = busy ? clock(now - conversation.startedAt)
    : !conversation.queued && lastRun?.durationMs !== undefined ? clock(lastRun.durationMs) : ''
  const timeLabel = busy ? t('session.elapsed', { time: elapsed })
    : elapsed ? t('session.took', { time: elapsed }) : ''

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (pinned.current && element) element.scrollTop = element.scrollHeight
  })

  const status = appStatus(app, t, locale)
  const menu = [
    ...(busy ? [{ key: 'stop', label: t('chat.stop'), onClick: () => conversation.stop() }]
      : onRun ? [{ key: 'run', label: t('session.run'), onClick: onRun }] : []),
    { key: 'refresh', label: t('nav.refresh'), onClick: () => { void conversation.reload() } },
  ]
  return <main className="screen session-page">
    <PageHeader title={app.name} subtitle={`${status.text} · ${status.detail}`} onExit={onBack} menu={menu}
      moreLabel={t('nav.more')} exitLabel={t('nav.exit')} menuCloseLabel={t('menu.close')} />
    <div ref={scrollRef} className="session-content" onScroll={(event) => {
      const element = event.currentTarget
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
    }}>
      <section className={`session-state${busy ? ' live' : ''}`}>
        <div className="session-state-line">
          <span className="session-state-mark">{busy ? <LoaderCircle className="spin" size={16} /> : <i />}</span>
          <span className="session-state-copy">
            <strong>{state}</strong>
            <small>{todos.length ? t('session.plan', { done, total: todos.length }) : status.detail}</small>
          </span>
          {elapsed && <time aria-label={timeLabel}>{elapsed}</time>}
        </div>
        {todos.length > 0 && <span className="session-state-progress"><i style={{ width: `${percent}%` }} /></span>}
      </section>
      {todos.length ? <PlanCard items={todos} t={t} /> : <div className="session-empty"><ListTodo size={21} /><p>{t('session.noPlan')}</p></div>}
      <h2 className="session-section-title"><span>{t('session.process')}</span>{entries.length > 0 && <small>{entries.length}</small>}</h2>
      {entries.length === 0 && !conversation.liveText
        ? <div className="session-empty"><Terminal size={21} /><p>{t('session.noSteps')}</p></div>
        : <ol className="session-log">
          {entries.map((entry) => <Entry key={entry.key} entry={entry} t={t}
            live={busy && 'step' in entry && !entry.step.doneAt ? conversation.liveReasoning : undefined} />)}
          {busy && conversation.liveText && <li className="session-report live">
            <span className="session-label">{t('session.report')}</span>
            <Markdown text={conversation.liveText} />
          </li>}
        </ol>}
    </div>
  </main>
}
