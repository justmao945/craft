import { Check } from 'lucide-react'
import { useState } from 'react'
import { PageBack, PageHeader } from './PageHeader'
import { WALLPAPERS, wallpaperName, wallpaperThumb } from '../wallpapers'
import type { WallpaperConfig, WallpaperPane } from '../wallpapers'
import type { Language, MessageKey, Translator } from '../i18n'
import './wallpaper.css'
import './drawerPages.css'

const PANE_LABELS: Record<WallpaperPane, MessageKey> = {
  desktop: 'wallpaper.desktop', chat: 'wallpaper.chat', tasks: 'wallpaper.tasks',
}
const PANES: WallpaperPane[] = ['desktop', 'chat', 'tasks']

/** Wallpapers of the three panes: shared by default, or picked per pane after turning sharing off. */
export function WallpaperPage({ config, onChange, language, onBack, t }: {
  config: WallpaperConfig
  onChange: (config: WallpaperConfig) => void
  language: Language
  onBack: () => void
  t: Translator
}) {
  const [pane, setPane] = useState<WallpaperPane>('desktop')
  const select = (id: string) => onChange(config.unified
    ? { ...config, desktop: id, chat: id, tasks: id }
    : { ...config, [pane]: id })
  // Turning sharing on adopts the pane being looked at for all three.
  const toggleUnified = () => onChange(config.unified
    ? { ...config, unified: false }
    : { unified: true, desktop: config[pane], chat: config[pane], tasks: config[pane] })

  return <main className="screen settings-page wallpaper-page">
    <PageHeader title={t('wallpaper.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="settings-page-content">
      <div className="settings-form">
        <section className="settings-group" aria-label={t('wallpaper.panes')}>
          <div className="settings-card wallpaper-panes">
            <div className="wallpaper-targets">
              {PANES.map((target) => <button key={target} className={`wallpaper-target${config.unified || pane === target ? ' selected' : ''}`}
                aria-label={t(PANE_LABELS[target])} aria-pressed={!config.unified && pane === target}
                disabled={config.unified} onClick={() => setPane(target)}>
                <img src={wallpaperThumb(config[target])} alt="" />
                <span>{t(PANE_LABELS[target])}</span>
              </button>)}
            </div>
            <button className="wallpaper-unified" role="switch" aria-checked={config.unified} onClick={toggleUnified}>
              <span className="wallpaper-unified-copy">
                <strong>{t('wallpaper.unified')}</strong>
                <small>{t('wallpaper.unifiedHint')}</small>
              </span>
              <span className={`switch${config.unified ? ' on' : ''}`} aria-hidden="true"><i /></span>
            </button>
          </div>
        </section>
        <section className="settings-group" aria-label={t('wallpaper.chooseAll')}>
          <p className="settings-group-title">{config.unified ? t('wallpaper.chooseAll') : t('wallpaper.chooseOne', { pane: t(PANE_LABELS[pane]) })}</p>
          <div className="settings-card wallpaper-picker">
            <div className="wallpaper-grid">
              {WALLPAPERS.map((wallpaper) => {
                const selected = config.unified ? config.desktop === wallpaper.id : config[pane] === wallpaper.id
                return <button key={wallpaper.id} className={`wallpaper-option${selected ? ' selected' : ''}`}
                  aria-label={wallpaperName(wallpaper.id, language)} aria-pressed={selected} onClick={() => select(wallpaper.id)}>
                  <img src={wallpaperThumb(wallpaper.id)} alt="" loading="lazy" />
                  <span className="wallpaper-option-name">{wallpaperName(wallpaper.id, language)}</span>
                  {selected && <span className="wallpaper-check"><Check size={13} /></span>}
                </button>
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  </main>
}
