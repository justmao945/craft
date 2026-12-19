import { ChevronRight, ListTodo, LoaderCircle } from 'lucide-react'
import { AppBadge } from './AppBadge'
import type { AppBadgeIcon } from './AppBadge'
import { PageHeader } from './PageHeader'
import type { Translator } from '../shared/i18n'

export interface TasksPageRow {
  id: string
  icon: AppBadgeIcon
  tone: string
  name: string
  /** The state shown next to the name. */
  status: string
  /** The current step or state detail, one line. */
  detail: string
  progress?: string
  percent?: number
  working?: boolean
  onOpen: () => void
}

/** Development projects as standard task cards: tap one to open its session. */
export function TasksPage({ rows, onRefresh, onBack, t }: { rows: TasksPageRow[]; onRefresh: () => void; onBack: () => void; t: Translator }) {
  const running = rows.filter((row) => row.working).length
  return <main className="screen page-screen">
    <PageHeader title={t('tasks.title')} subtitle={running ? t('tasks.running', { count: running }) : t('tasks.quiet')}
      onExit={onBack} moreLabel={t('nav.more')} exitLabel={t('nav.exit')} menuCloseLabel={t('menu.close')}
      menu={[{ key: 'refresh', label: t('nav.refresh'), onClick: onRefresh }]} />
    <div className="page-list">
      {rows.map((row) => <button className="task-card" key={row.id} onClick={row.onOpen}>
        <span className="task-card-head">
          <AppBadge icon={row.icon} tone={row.tone} size={42} />
          <span className="task-card-title">
            <strong>{row.name}</strong>
            <small className={row.working ? 'live' : ''}>
              {row.working ? <LoaderCircle className="spin" size={12} /> : <i className="task-dot" />}
              {row.status}{row.progress ? ` · ${row.progress}` : ''}
            </small>
          </span>
          <ChevronRight size={18} />
        </span>
        <span className="task-card-detail">{row.detail}</span>
        {row.percent !== undefined && <span className="task-card-progress"><i style={{ width: `${row.percent}%` }} /></span>}
      </button>)}
      {rows.length === 0 && <div className="page-empty">
        <span className="page-empty-icon"><ListTodo size={26} /></span>
        <strong>{t('tasks.empty')}</strong>
        <p>{t('tasks.emptyHint')}</p>
      </div>}
    </div>
  </main>
}
