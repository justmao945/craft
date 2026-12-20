import type { DevelopmentEntry, DevelopmentProgress } from '../app/developmentProgress'
import type { Translator } from '../shared/i18n'
import { AppBadge } from './AppBadge'

function stateLabel(entry: DevelopmentEntry, t: Translator): string {
  switch (entry.state) {
    case 'working': return t('development.state.working')
    case 'queued': return t('development.state.queued')
    case 'waiting': return t('development.state.waiting')
    case 'paused': return t('development.state.paused')
  }
}

function detailLabel(entry: DevelopmentEntry, t: Translator): string {
  if (entry.state === 'queued' && entry.queued > 0) return t('development.queuedDetail', { count: entry.queued })
  if (entry.total === 0) return t('development.waitingPlan')
  if (!entry.current) return ''
  return entry.state === 'working'
    ? t('development.current', { task: entry.current })
    : t('development.next', { task: entry.current })
}

/** The long-press sheet on the Apps button: one progress row per developing App, each opening
 * its Development App task detail. */
export function DevelopmentProgressPanel({ development, t, onOpen }: {
  development: DevelopmentProgress
  t: Translator
  onOpen: (id: string) => void
}) {
  const { entries } = development
  return <section className="plus-panel progress-panel" role="dialog" aria-label={t('development.title')}>
    {entries.length > 0
      ? <div className="progress-list">
        {entries.map((entry) => {
          const detail = detailLabel(entry, t)
          return <button type="button" className={`progress-row state-${entry.state}`} key={entry.id}
            onClick={() => onOpen(entry.id)}>
            <AppBadge icon={entry.icon} tone={entry.tone} size={36} />
            <div className="progress-row-main">
              <div className="progress-row-head">
                <strong>{entry.name}</strong>
                {entry.total > 0
                  ? <span>{entry.completed}/{entry.total}</span>
                  : <span className="progress-row-status"><i />{stateLabel(entry, t)}</span>}
              </div>
              <small>
                {entry.total > 0 && <em>{stateLabel(entry, t)}</em>}
                {detail && <span>{detail}</span>}
              </small>
              {entry.total > 0 && <span className="progress-bar" aria-hidden="true"><i style={{ width: `${entry.percent}%` }} /></span>}
            </div>
            <svg className="progress-chevron" viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5" /></svg>
          </button>
        })}
      </div>
      : <div className="progress-empty">
        <strong>{t('development.empty')}</strong>
        <p>{t('development.emptyHint')}</p>
      </div>}
  </section>
}
