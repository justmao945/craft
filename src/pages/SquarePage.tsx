import { LoaderCircle, Play } from 'lucide-react'
import { PageBack, PageHeader } from '../components/PageHeader'
import type { Translator } from '../i18n'
import { squareWorks } from '../square/catalog'
import type { SquareWork } from '../square/catalog'

/** The Square: the featured work on top, the rest below; each runs as it is or is developed further.
 *  A card installs a work once, then the same button opens its development conversation. */
export function SquarePage({ busy, onBack, onRun, onDevelop, isInstalled, t }: {
  busy: boolean
  onBack: () => void
  onRun: (work: SquareWork) => void
  onDevelop: (work: SquareWork) => void
  isInstalled: (work: SquareWork) => boolean
  t: Translator
}) {
  return <main className="screen square-page">
    <PageHeader title={t('discover.title')} subtitle={t('discover.subtitle')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <section className="square-scroll" aria-label={t('discover.title')}>
      {squareWorks.slice(0, 1).map((work) => {
        const Icon = work.icon
        return <article className="square-feature" key={work.id}>
          <span className={`template-icon tone-${work.tone}`}><Icon size={42} /></span>
          <h2>{t(`square.${work.id}.name`)}</h2>
          <p>{t(`square.${work.id}.description`)}</p>
          <div className="square-feature-actions">
            <button className="square-run" disabled={busy} onClick={() => onRun(work)}>
              {busy ? <LoaderCircle className="spin" size={17} /> : <Play size={15} fill="currentColor" />}{t('square.run')}
            </button>
            <button className="square-install" disabled={busy} onClick={() => onDevelop(work)}>{isInstalled(work) ? t('square.develop') : t('square.install')}</button>
          </div>
        </article>
      })}
      <div className="square-list">
        {squareWorks.slice(1).map((work) => {
          const Icon = work.icon
          return <article className="square-card" key={work.id}>
            <button className="square-card-main" disabled={busy} onClick={() => onRun(work)}>
              <span className={`template-icon tone-${work.tone}`}><Icon size={24} /></span>
              <span className="square-card-copy"><strong>{t(`square.${work.id}.name`)}</strong><small>{t(`square.${work.id}.description`)}</small></span>
            </button>
            <button className="square-install" disabled={busy} onClick={() => onDevelop(work)}>{isInstalled(work) ? t('square.develop') : t('square.install')}</button>
          </article>
        })}
      </div>
    </section>
  </main>
}
