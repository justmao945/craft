import type { ContextBreakdown, ContextCategory } from '../shared/types'
import type { Translator } from '../shared/i18n'

const CATEGORY_ORDER: ContextCategory[] = ['system', 'tools', 'plan', 'dialogue', 'calls', 'results', 'compaction', 'attachments', 'other']

function formatTokens(value: number): string {
  const trim = (text: string) => text.replace(/\.0$/, '')
  if (value >= 1_000_000) return `${trim((value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1))}M`
  if (value >= 1_000) return `${trim((value / 1_000).toFixed(value >= 100_000 ? 0 : 1))}k`
  return String(value)
}

function categoryLabel(id: ContextCategory, t: Translator): string {
  switch (id) {
    case 'system': return t('context.part.system')
    case 'tools': return t('context.part.tools')
    case 'plan': return t('context.part.plan')
    case 'dialogue': return t('context.part.dialogue')
    case 'calls': return t('context.part.calls')
    case 'results': return t('context.part.results')
    case 'compaction': return t('context.part.compaction')
    case 'attachments': return t('context.part.attachments')
    case 'other': return t('context.part.other')
  }
}

/** Long-press sheet on the + button: where the latest live model context is spent. */
export function ContextUsagePanel({ breakdown, windowTokens, triggerTokens, hasUsage, t }: {
  breakdown?: ContextBreakdown
  windowTokens: number
  triggerTokens: number
  hasUsage: boolean
  t: Translator
}) {
  const total = breakdown?.total ?? 0
  const order = new Map(CATEGORY_ORDER.map((id, index) => [id, index]))
  const parts = (breakdown?.parts ?? [])
    .filter((part) => part.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  if (!parts.length || total <= 0) {
    return <section className="plus-panel context-panel" role="dialog" aria-label={t('context.title')}>
      <div className="context-empty">
        <strong>{t(hasUsage ? 'context.stale' : 'context.empty')}</strong>
        <p>{t(hasUsage ? 'context.staleHint' : 'context.emptyHint')}</p>
      </div>
    </section>
  }
  const thresholdPercent = triggerTokens > 0 ? Math.min(100, Math.max(0, Math.round(total / triggerTokens * 100))) : 0
  return <section className="plus-panel context-panel" role="dialog" aria-label={t('context.title')}>
    <div className="context-meta">
      <span>{t('context.used', { used: formatTokens(total), window: formatTokens(windowTokens) })}</span>
      <span>{t('context.threshold', { threshold: formatTokens(triggerTokens), percent: thresholdPercent })}</span>
    </div>
    <div className="context-stack" aria-hidden="true">
      {parts.map((part) => <i key={part.id} className={`ctx-${part.id}`} style={{ width: `${part.tokens / total * 100}%` }} />)}
    </div>
    <div className="context-list">
      {parts.map((part) => {
        const share = part.tokens / total * 100
        return <div className="context-row" key={part.id}>
          <i className={`context-dot ctx-${part.id}`} aria-hidden="true" />
          <span className="context-name">{categoryLabel(part.id, t)}</span>
          <span className="context-tokens">{formatTokens(part.tokens)}</span>
          <span className="context-percent">{share > 0 && share < 0.1 ? '<0.1%' : `${share.toFixed(1)}%`}</span>
        </div>
      })}
    </div>
    <p className="context-note">{t('context.estimateNote')}</p>
  </section>
}
