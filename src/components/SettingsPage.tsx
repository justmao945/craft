import { Image, SlidersHorizontal } from 'lucide-react'
import { PageBack, PageHeader } from './PageHeader'
import { StatusLine, WorkRow } from './workViews'
import type { Translator } from '../i18n'
import './drawerPages.css'

/** Settings home; model and wallpaper details live on their own secondary pages. */
export function SettingsPage({ modelLabel, wallpaperLabel, onOpenModel, onOpenWallpaper, onBack, t }: {
  modelLabel: string
  wallpaperLabel: string
  onOpenModel: () => void
  onOpenWallpaper: () => void
  onBack: () => void
  t: Translator
}) {
  return <main className="screen settings-page">
    <PageHeader title={t('settings.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="settings-page-content">
      <div className="settings-form">
        <section className="settings-group" aria-label={t('settings.title')}>
          <div className="settings-card settings-menu">
            <WorkRow icon={Image} tone="lavender" name={t('wallpaper.title')} status={<StatusLine text={wallpaperLabel} />} onOpen={onOpenWallpaper} />
            <WorkRow icon={SlidersHorizontal} tone="accent" name={t('settings.modelTitle')} status={<StatusLine text={modelLabel} />} onOpen={onOpenModel} />
          </div>
        </section>
      </div>
    </div>
  </main>
}
