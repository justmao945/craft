import { ChevronRight, LoaderCircle } from 'lucide-react'
import { AppBadge } from './AppBadge'
import type { AppBadgeIcon } from './AppBadge'
import { PageBack, PageHeader } from './PageHeader'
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

/** Development projects as a standard list page: tap a row to open its session. */
export function TasksPage({ rows, onBack, t }: { rows: TasksPageRow[]; onBack: () => void; t: Translator }) {
  const running = rows.filter((row) => row.working).length
  return <main className="screen page-screen">
    <PageHeader title={t('tasks.title')} subtitle={running ? t('tasks.running', { count: running }) : t('tasks.quiet')}
      leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="page-list">
      {rows.map((row) => <div className="list-row" key={row.id}>
        <button className="list-row-main" onClick={row.onOpen}>
          <AppBadge icon={row.icon} tone={row.tone} size={40} />
          <span className="list-row-copy">
            <strong>{row.name}</strong>
            <small>{row.working && <LoaderCircle className="spin" size={11} />}{row.status}{row.progress ? ` · ${row.progress}` : ''}</small>
            <small className="list-row-detail">{row.detail}</small>
            {row.percent !== undefined && <span className="list-progress"><i style={{ width: `${row.percent}%` }} /></span>}
          </span>
          <ChevronRight size={16} />
        </button>
      </div>)}
      {rows.length === 0 && <p className="list-empty">{t('tasks.empty')} {t('tasks.emptyHint')}</p>}
    </div>
  </main>
}
