import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { schedules } from '@craft/sdk'
import type { ScheduleTask } from '@craft/sdk'
import { formatTime, repeatLabel } from './schedule'
import { locale, t } from './i18n'
import { AlarmClock, AlertTriangle, Bell, CheckCircle2, ChevronDown, Clock, RefreshCw, Sparkles } from './icons'
import './base.css'
import './styles.css'
import './states.css'

/** The result a card shows in full, or clamps until the reader asks for the rest. */
const CLAMP_LENGTH = 260
const BRIEF_CLAMP_LENGTH = 80

type Status = 'scheduled' | 'completed' | 'failed'

function RefreshGlyph({ spinning }: { spinning: boolean }) {
  return <RefreshCw className={spinning ? 'spin' : ''} size={19} strokeWidth={1.9} aria-hidden="true" />
}

function StatusPill({ status }: { status: Status }) {
  const label = status === 'scheduled' ? t('statusScheduled') : status === 'completed' ? t('statusCompleted') : t('statusFailed')
  return <span className={`status-pill ${status}`}><i aria-hidden="true" />{label}</span>
}

function TaskCard({ task, now, targeted = false }: { task: ScheduleTask; now: number; targeted?: boolean }) {
  const [expanded, setExpanded] = useState(targeted)
  const cardRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (targeted) cardRef.current?.scrollIntoView({ block: 'center' })
  }, [targeted])
  const [briefExpanded, setBriefExpanded] = useState(false)
  const longBrief = task.brief.length > BRIEF_CLAMP_LENGTH
  const result = task.lastResult.trim()
  const error = task.lastError.trim()
  const body = error || result
  const long = body.length > CLAMP_LENGTH
  const clamped = !expanded && long
  const status: Status = error ? 'failed' : task.status
  const repeat = repeatLabel(task)
  const when = task.enabled
    ? formatTime(task.nextRunAt, now, locale)
    : task.lastRunAt
      ? formatTime(task.lastRunAt, now, locale)
      : t('finished')
  const KindIcon = task.kind === 'agent' ? Sparkles : Bell
  return <article ref={cardRef} className={`task-card ${status}${targeted ? ' targeted' : ''}`} data-testid={`schedules-card-${task.id}`}>
    <div className="task-top">
      <span className={`task-kind ${task.kind}`} aria-label={t(task.kind === 'reminder' ? 'kindReminder' : 'kindAgent')}>
        <KindIcon size={19} strokeWidth={1.8} aria-hidden="true" />
      </span>
      <div className="task-copy">
        <div className="task-title-row">
          <h2 className="task-title">{task.title}</h2>
          <StatusPill status={status} />
        </div>
        {task.brief && <p className={briefExpanded ? 'task-brief expanded' : 'task-brief'}>{task.brief}</p>}
        {longBrief && <button className="brief-more" aria-expanded={briefExpanded} onClick={() => setBriefExpanded(!briefExpanded)}>
          {briefExpanded ? t('showLess') : t('showMore')}
        </button>}
      </div>
    </div>
    <div className="task-timing">
      <span className="timing-icon" aria-hidden="true">
        {task.enabled ? <Clock size={15} strokeWidth={1.9} /> : <CheckCircle2 size={15} strokeWidth={1.9} />}
      </span>
      <div className="timing-copy">
        <span>{task.enabled ? t('nextRunLabel') : t('lastRunLabel')}</span>
        <strong>{when}</strong>
      </div>
      {repeat && <span className="task-repeat">{repeat}</span>}
    </div>
    {body
      ? <div className={`task-result${error ? ' error' : ''}`}>
        <div className="result-head">
          <span>{error ? t('errorResult') : t('lastResult')}</span>
          {task.enabled && task.lastRunAt > 0 && <small>{formatTime(task.lastRunAt, now, locale)}</small>}
        </div>
        <p className={clamped ? 'result-text clamped' : 'result-text'}>{body}</p>
        {long && <button className="more" aria-expanded={expanded} data-testid={`schedules-more-${task.id}`} onClick={() => setExpanded(!expanded)}>
          {expanded ? t('showLess') : t('showMore')}<ChevronDown className={expanded ? 'flip' : ''} size={14} aria-hidden="true" />
        </button>}
      </div>
      : <p className="task-idle">{task.enabled ? t('waitingFirstRun') : t('noRunRecord')}</p>}
  </article>
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return <section className="task-section">
    <header className="section-head">
      <h2>{title}</h2>
      <span>{count}</span>
    </header>
    <div className="task-list">{children}</div>
  </section>
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return <section className="notice" role="status">
    <span className="notice-icon" aria-hidden="true"><AlertTriangle size={21} strokeWidth={1.8} /></span>
    <div><h2>{title}</h2>{children}</div>
  </section>
}

function Empty() {
  return <section className="empty" data-testid="schedules-empty">
    <span className="empty-icon" aria-hidden="true"><AlarmClock size={29} strokeWidth={1.55} /></span>
    <h2>{t('emptyTitle')}</h2>
    <p>{t('emptyHint')}</p>
  </section>
}

function Skeleton() {
  return <div className="skeleton-list" aria-hidden="true">
    {[0, 1].map((index) => <section className="task-card skeleton" key={index}>
      <span className="skeleton-icon" />
      <span className="skeleton-line wide" />
      <span className="skeleton-line" />
      <span className="skeleton-block" />
    </section>)}
  </div>
}

function App() {
  const targetId = window.CRAFT_CONTEXT?.scheduleId
  const [tasks, setTasks] = useState<ScheduleTask[] | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await schedules.list()
      setTasks(data.tasks)
      setNow(data.now)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // Keep "today"/"tomorrow" and relative times current without another native read.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  // A run finishes in the background; reading again when the page returns keeps the list current.
  useEffect(() => {
    const listener = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  }, [load])

  const groups = useMemo(() => {
    const upcoming = (tasks ?? []).filter((task) => task.enabled).sort((a, b) => a.nextRunAt - b.nextRunAt)
    const history = (tasks ?? []).filter((task) => !task.enabled)
      .sort((a, b) => (b.lastRunAt || b.createdAt) - (a.lastRunAt || a.createdAt))
    return { upcoming, history }
  }, [tasks])

  const summary = tasks === null ? t('loading') : t('summary', {
    upcoming: String(groups.upcoming.length), finished: String(groups.history.length),
  })

  return <main className="page">
    <header className="app-nav"><h1>{t('title')}</h1></header>
    <div className="page-scroll">
      <div className="page-body">
        <header className="page-head">
          <p className="meta">{summary}</p>
          <button className="refresh" data-testid="schedules-refresh" aria-label={loading ? t('refreshing') : t('refresh')} disabled={loading} onClick={() => void load()}>
            <RefreshGlyph spinning={loading} />
          </button>
        </header>

        {error && (tasks === null
          ? <Notice title={t('errorTitle')}>
            <p className="notice-error">{error}</p>
            <button className="retry" data-testid="schedules-retry" onClick={() => void load()}>{t('retry')}</button>
          </Notice>
          : <section className="refresh-error" role="status">
            <span>{t('errorTitle')}</span>
            <button onClick={() => void load()}>{t('retry')}</button>
          </section>)}

        {tasks === null && !error
          ? <Skeleton />
          : tasks !== null && tasks.length === 0
            ? <Empty />
            : <>
              {groups.upcoming.length > 0 && <Section title={t('sectionUpcoming')} count={groups.upcoming.length}>
                {groups.upcoming.map((task) => <TaskCard key={task.id} task={task} now={now} targeted={task.id === targetId} />)}
              </Section>}
              {groups.history.length > 0 && <Section title={t('sectionHistory')} count={groups.history.length}>
                {groups.history.map((task) => <TaskCard key={task.id} task={task} now={now} targeted={task.id === targetId} />)}
              </Section>}
            </>}
      </div>
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
