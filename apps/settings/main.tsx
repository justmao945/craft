import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

interface SettingsData {
  apiKey: string
  reasoningEffort: 'none' | 'low' | 'high' | 'max'
  compactionPercent: number
}

declare global {
  interface Window {
    CraftSystem?: { invoke(action: string, payload?: string): string }
    /** Native Back asks the App to close its inner page before leaving the App. */
    craftSystemBack?: () => boolean
  }
}

const zh = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
const LABELS = {
  model: zh ? '模型' : 'Model',
  service: zh ? '模型服务' : 'Model service',
  apiKey: 'API Key',
  keyNote: zh ? 'API Key 加密保存在本机，仅用于模型请求' : 'The API key is encrypted on this device and only used for model requests',
  generation: zh ? '生成偏好' : 'Generation',
  effort: zh ? '思考强度' : 'Thinking effort',
  effortHint: zh ? '更高强度通常更慢，也会消耗更多 Token' : 'Higher effort is slower and uses more tokens',
  compaction: zh ? '压缩阈值' : 'Compaction threshold',
  context: zh ? '1M 上下文' : '1M context',
  save: zh ? '保存配置' : 'Save settings',
  saved: zh ? '已保存' : 'Saved',
  effortNone: zh ? '关闭' : 'Off',
  effortLow: zh ? '低' : 'Low',
  effortHigh: zh ? '高' : 'High',
  effortMax: zh ? '最高' : 'Max',
}

const EFFORTS: SettingsData['reasoningEffort'][] = ['none', 'low', 'high', 'max']

const tokenLabel = (value: number) => value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`

function loadSettings(): SettingsData {
  try {
    const raw = window.CraftSystem?.invoke('settings:data', '')
    if (raw) return JSON.parse(raw) as SettingsData
  } catch {}
  return { apiKey: '', reasoningEffort: 'high', compactionPercent: 50 }
}

function invoke(action: string, payload?: string) {
  try {
    window.CraftSystem?.invoke(action, payload)
    return true
  } catch {
    return false
  }
}

function Glyph({ children }: { children: ReactNode }) {
  return <span className="set-icon">{children}</span>
}

function Chevron() {
  return <svg className="set-chevron" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function SettingsApp() {
  const [data, setData] = useState<SettingsData>(() => loadSettings())
  const [page, setPage] = useState<'home' | 'model'>('home')
  const [saved, setSaved] = useState('')
  const [threshold, setThreshold] = useState(String(data.compactionPercent))

  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(''), 1400)
    return () => window.clearTimeout(timer)
  }, [saved])

  useEffect(() => {
    window.craftSystemBack = () => {
      if (page === 'home') return false
      setPage('home')
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [page])

  const commitModel = () => {
    const value = Math.min(100, Math.max(1, Math.round(Number(threshold) || data.compactionPercent)))
    const next = { ...data, compactionPercent: value }
    setData(next)
    setThreshold(String(value))
    const ok = invoke('settings:saveConfig', JSON.stringify({
      apiKey: next.apiKey,
      reasoningEffort: next.reasoningEffort,
      compactionPercent: value,
    }))
    setSaved(ok ? LABELS.saved : '')
  }

  if (page === 'model') {
    const windowTokens = 1_000_000
    const triggerTokens = Math.round(windowTokens * (Number(threshold) || data.compactionPercent) / 100)
    return <div className="set-root">
      <div className="set-scroll" key={page}>
        <h1 className="set-title">{LABELS.model}</h1>
        <section className="set-group">
          <p className="set-group-title">{LABELS.service}</p>
          <div className="set-card set-fields">
            <label className="set-field">
              <span>{LABELS.apiKey}</span>
              <input type="password" autoComplete="off" placeholder="sk-…" value={data.apiKey}
                onChange={(event) => setData({ ...data, apiKey: event.target.value })} />
            </label>
            <p className="set-note">
              {LABELS.keyNote}
            </p>
            <div className="set-static-row">
              <span>DeepSeek</span>
              <small>{LABELS.context}</small>
            </div>
          </div>
        </section>
        <section className="set-group">
          <p className="set-group-title">{LABELS.generation}</p>
          <div className="set-card set-generation">
            <div className="set-setting">
              <strong>{LABELS.effort}</strong>
              <small>{LABELS.effortHint}</small>
              <div className="set-effort" role="group" aria-label={LABELS.effort}>
                {EFFORTS.map((effort) => <button key={effort} className={data.reasoningEffort === effort ? 'active' : ''}
                  onClick={() => setData({ ...data, reasoningEffort: effort })}>{LABELS[`effort${effort[0].toUpperCase()}${effort.slice(1)}` as keyof typeof LABELS]}</button>)}
              </div>
            </div>
            <div className="set-setting set-compaction">
              <span>
                <strong>{LABELS.compaction}</strong>
                <small>{zh ? `上下文达到 ${tokenLabel(triggerTokens)} 时压缩` : `Compacts when the context reaches ${tokenLabel(triggerTokens)}`}</small>
              </span>
              <label className="set-number">
                <input type="number" inputMode="numeric" min={1} max={100} value={threshold}
                  onChange={(event) => setThreshold(event.target.value)}
                  onBlur={commitModel} />
                <span>%</span>
              </label>
            </div>
          </div>
        </section>
        <button className="set-save" onClick={commitModel}>{LABELS.save}</button>
      </div>
      {saved && <div className="set-toast">{saved}</div>}
    </div>
  }

  const modelReady = !!data.apiKey
  return <div className="set-root">
    <div className="set-scroll" key={page}>
      <div className="set-card set-menu">
        <button className="set-row" onClick={() => setPage('model')}>
          <Glyph><svg viewBox="0 0 24 24" fill="none"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><circle cx="16" cy="7" r="2" stroke="currentColor" strokeWidth="1.8" /><circle cx="8" cy="17" r="2" stroke="currentColor" strokeWidth="1.8" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.model}</strong><small>DeepSeek · {modelReady ? (zh ? '已配置' : 'Configured') : (zh ? '未配置' : 'Not configured')}</small></span>
          <Chevron />
        </button>
      </div>
      <p className="set-footnote">Craft · {zh ? '系统应用' : 'System App'}</p>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<SettingsApp />)
