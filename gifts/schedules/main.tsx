import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { schedules } from '@craft/sdk'
import { formatClock, formatTime, type ScheduleTask } from './schedule'
import { locale, t } from './i18n'
import './styles.css'

/** The result a card shows in full, or clamped until the reader asks for the rest. */
const CLAMP_LENGTH = 240

function RefreshGlyph({ spinning }: { spinning: boolean }) {
  return <svg className={spinning ? 'spin' : ''} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 11a8 8 0 1 0-2.3 5.7" />
    <path d="M20 5v6h-6" />
  </svg>
}

function StatusPill({ status }: { status: ScheduleTask['status'] }) {
  const label = status === 'scheduled' ? t('statusScheduled') : status === 'completed' ? t('statusCompleted') : t('statusFailed')
  return <span className={`pill status ${status}`}>{label}</span>
}

function TaskCard({ task, now }: { task: ScheduleTask; now: number }) {
  const [expanded, setExpanded] = useState(false)
  const result = task.lastResult.trim()
  const error = task.lastError.trim()
  const clamped = !expanded && result.length > CLAMP_LENGTH
  const when = task.enabled
    ? t('nextRun', { time: formatTime(task.nextRunAt, now, locale) })
    : t('finished')
  return <article className="card task" data-testid={`schedules-card-${task.id}`}>
    <div className="task-head">
      <span className="pill kind">{t(task.kind === 'reminder' ? 'kindReminder' : 'kindAgent')}</span>
      <StatusPill status={error ? 'failed' : task.status} />
      <span className="task-when">{when}</span>
    </div>
    <h2 className="task-title">{task.title}</h2>
    <p className="task-brief">{task.brief}</p>
    {task.intervalMinutes > 0 && <p className="task-repeat">{t('repeats', { minutes: String(task.intervalMinutes) })}</p>}
    <div className="task-result">
      <span className="task-result-label">{task.lastRunAt ? t('lastRun', { time: formatTime(task.lastRunAt, now, locale) }) : t('neverRun')}</span>
      {error
        ? <p className="task-error">{error}</p>
        : result
          ? <p className={clamped ? 'task-text clamped' : 'task-text'}>{result}</p>
          : null}
      {result.length > CLAMP_LENGTH && !error && <button className="more" data-testid={`schedules-more-${task.id}`} onClick={() => setExpanded(!expanded)}>{expanded ? t('showLess') : t('showMore')}</button>}
    </div>
  </article>
}

function App() {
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
  // A run finishes in the background; reading again when the page returns keeps the list current.
  useEffect(() => {
    const listener = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  }, [load])

  return <div className="page">
    <header className="page-head">
      <div className="page-copy">
        <h1>{t('title')}</h1>
        {tasks && <p className="meta">{t('count', { count: String(tasks.length) })} · {t('updated', { time: formatClock(now, locale) })}</p>}
      </div>
      <button className="refresh" data-testid="schedules-refresh" aria-label={loading ? t('refreshing') : t('refresh')} disabled={loading} onClick={() => void load()}>
        <RefreshGlyph spinning={loading} />
      </button>
    </header>
    {error
      ? <section className="card notice" data-testid="schedules-error">
        <h2>{t('errorTitle')}</h2>
        <p className="task-error">{error}</p>
        <button className="retry" data-testid="schedules-retry" onClick={() => void load()}>{t('retry')}</button>
      </section>
      : tasks === null
        ? <section className="card skeleton-card" aria-hidden="true"><i /><i /><i /></section>
        : tasks.length === 0
          ? <section className="card notice" data-testid="schedules-empty">
            <h2>{t('emptyTitle')}</h2>
            <p>{t('emptyHint')}</p>
          </section>
          : <div className="list">{tasks.map((task) => <TaskCard key={task.id} task={task} now={now} />)}</div>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
