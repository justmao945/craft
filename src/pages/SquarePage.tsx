import { useState } from 'react'
import { ChevronRight, LoaderCircle, Search } from 'lucide-react'
import { PageBack, PageHeader } from '../components/PageHeader'
import type { Translator } from '../i18n'
import { squareWorks } from '../square/catalog'
import type { SquareCategory, SquareId, SquareWork } from '../square/catalog'

/** The Square: one card per work with its description, version, author, release date and version
 *  history, and a single Install / Uninstall button. A tap on the card installs the work, then runs it. */
export function SquarePage({ busy, confirming, locale, onBack, onOpen, onInstall, onVersions, onUninstall, isInstalled, t }: {
  busy: boolean
  /** The work whose Uninstall is armed for its confirming second tap. */
  confirming: SquareId | undefined
  locale: string
  onBack: () => void
  /** Installs the work when it is not, then runs it. */
  onOpen: (work: SquareWork) => void
  /** Installs the work and stays on the Square. */
  onInstall: (work: SquareWork) => void
  onVersions: (work: SquareWork) => void
  onUninstall: (work: SquareWork) => void
  isInstalled: (work: SquareWork) => boolean
  t: Translator
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<SquareCategory | 'all'>('all')
  const needle = query.trim().toLocaleLowerCase(locale)
  const categories: readonly (SquareCategory | 'all')[] = ['all', 'productivity', 'finance', 'lifestyle', 'learning']
  const filteredWorks = squareWorks.filter((work) => {
    if (category !== 'all' && work.category !== category) return false
    if (!needle) return true
    return [t(`square.${work.id}.name`), t(`square.${work.id}.description`), work.author]
      .some((text) => text.toLocaleLowerCase(locale).includes(needle))
  })

  return <main className="screen square-page">
    <PageHeader title={t('discover.title')} subtitle={t('discover.subtitle')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <section className="square-scroll" aria-label={t('discover.title')}>
      <label className="square-search"><Search size={18} /><input type="search" value={query} aria-label={t('square.search')} placeholder={t('square.search')} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="square-categories" role="group" aria-label={t('square.category')}>
        {categories.map((item) => <button key={item} className={category === item ? 'active' : ''} aria-pressed={category === item} onClick={() => setCategory(item)}>{t(`square.category.${item}`)}</button>)}
      </div>
      <div className="square-list">
        {filteredWorks.map((work) => {
          const Icon = work.icon
          const name = t(`square.${work.id}.name`)
          const latest = work.releases[0]
          const released = new Date(`${latest.date}T00:00:00`).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
          return <article className="square-card" key={work.id}>
            <div className="square-card-top">
              <button className="square-card-main" disabled={busy} onClick={() => onOpen(work)}>
                <span className={`template-icon tone-${work.tone}`}><Icon size={24} /></span>
                <span className="square-card-copy"><strong>{name}</strong><small>{t(`square.${work.id}.description`)}</small></span>
              </button>
              {isInstalled(work)
                ? <button className={`square-install ${confirming === work.id ? 'confirming' : ''}`} disabled={busy} onClick={() => onUninstall(work)}>
                  {confirming === work.id ? t('square.uninstallConfirm') : t('square.uninstall')}
                </button>
                : <button className="square-install" disabled={busy} onClick={() => onInstall(work)}>
                  {busy ? <LoaderCircle className="spin" size={16} /> : null}{t('square.install')}
                </button>}
            </div>
            <button className="square-card-meta" aria-label={`${t('versions.title')} · ${name}`} onClick={() => onVersions(work)}>
              <small>v{latest.version} · {t('square.author', { name: work.author })}</small>
              <small>{t('square.released', { date: released })}</small>
              <span>{t('versions.title')}<ChevronRight size={14} /></span>
            </button>
          </article>
        })}
        {filteredWorks.length === 0 && <p className="square-empty">{t('square.empty')}</p>}
      </div>
    </section>
  </main>
}
