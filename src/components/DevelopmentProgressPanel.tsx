import type { DevelopmentEntry, DevelopmentProgress } from '../app/developmentProgress'
import type { Translator } from '../shared/i18n'
import { AppBadge } from './AppBadge'

function stateLabel(entry: DevelopmentEntry, t: Translator): string {
  switch (entry.state) {
    case 'working': return t('development.state.working')
    case 'queued': return t('development.state.queued')
    case 'waiting': return t('development.state.waiting')
    case 'done': return t('development.state.done')
    case 'idle': return t('development.state.idle')
    case 'paused': return t('development.state.paused')
  }
}

function detailLabel(entry: DevelopmentEntry, t: Translator): string {
  if (entry.state === 'queued' && entry.queued > 0) return t('development.queuedDetail', { count: entry.queued })
  if (entry.total === 0) return entry.state === 'idle' ? t('development.noPlan') : t('development.waitingPlan')
  if (entry.state === 'done' || !entry.current) return ''
  return entry.state === 'working'
    ? t('development.current', { task: entry.current })
    : t('development.next', { task: entry.current })
}

/** The long-press sheet on the Apps button: aggregate progress and one row per App, with version switches. */
export function DevelopmentProgressPanel({ development, t, onOpenApp }: {
  development: DevelopmentProgress
  t: Translator
  onOpenApp: (appId: string, environment: 'release' | 'draft') => void
}) {
  const { entries, total, completed, percent, active } = development
  const summary = total > 0
    ? t('development.overall', { completed, total })
    : active ? t('development.state.working') : t('development.empty')
  return <section className="plus-panel progress-panel" role="dialog" aria-label={t('development.title')}>
    <header className="progress-head">
      <div>
        <strong>{t('development.title')}</strong>
        <small>{summary}</small>
      </div>
      {total > 0 && <span className="progress-percent">{Math.round(percent)}%</span>}
    </header>
    {(total > 0 || active) && <div className="progress-overall">
      <span className="progress-bar" aria-hidden="true">
        {total > 0
          ? <i className={active ? 'flow' : ''} style={{ width: `${percent}%` }} />
          : <i className="indeterminate" />}
      </span>
    </div>}
    {entries.length > 0
      ? <div className="progress-list">
        {entries.map((entry) => {
          const detail = detailLabel(entry, t)
          return <div className={`progress-row state-${entry.state}`} key={entry.id}>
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
              {(entry.hasRelease || entry.hasDraft) && <div className="progress-row-versions">
                <span>{t('development.version')}</span>
                <div className="version-switch" role="group" aria-label={t('development.version')}>
                  {entry.hasRelease && <button type="button" className="version-chip release"
                    onClick={() => onOpenApp(entry.id, 'release')}>{t('development.version.release')}</button>}
                  {entry.hasDraft && <button type="button" className="version-chip draft"
                    onClick={() => onOpenApp(entry.id, 'draft')}>{t('development.version.draft')}</button>}
                </div>
              </div>}
            </div>
          </div>
        })}
      </div>
      : <div className="progress-empty">
        <strong>{t('development.empty')}</strong>
        <p>{t('development.emptyHint')}</p>
      </div>}
  </section>
}
