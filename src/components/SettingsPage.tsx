import { GitFork, SlidersHorizontal } from 'lucide-react'
import { PageBack, PageHeader } from './PageHeader'
import { StatusLine, WorkRow } from './workViews'
import type { Translator } from '../i18n'

/** Settings home; connection and model details live on their own secondary pages. */
export function SettingsPage({ modelLabel, onOpenModel, onOpenGitHub, onBack, t }: {
  modelLabel: string
  onOpenModel: () => void
  onOpenGitHub: () => void
  onBack: () => void
  t: Translator
}) {
  return <main className="screen settings-page">
    <PageHeader title={t('settings.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="settings-page-content">
      <div className="settings-form">
        <section className="settings-group" aria-label={t('settings.services')}>
          <p className="settings-group-title">{t('settings.services')}</p>
          <div className="settings-card settings-menu">
            <WorkRow icon={GitFork} tone="mint" name={t('github.title')} status={<StatusLine text={t('github.settingsStatus')} />} onOpen={onOpenGitHub} />
            <WorkRow icon={SlidersHorizontal} tone="accent" name={t('settings.modelTitle')} status={<StatusLine text={modelLabel} />} onOpen={onOpenModel} />
          </div>
        </section>
      </div>
    </div>
  </main>
}
