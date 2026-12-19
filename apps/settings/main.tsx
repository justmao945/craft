import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { settings } from '@craft/sdk'
import type { ChatWallpaper, ModelSettings, SettingsData } from '@craft/sdk'
import './styles.css'

const zh = navigator.language.toLowerCase().startsWith('zh')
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
  wallpaper: zh ? '聊天壁纸' : 'Chat wallpaper',
  wallpaperHint: zh ? '仅应用于聊天页面' : 'Applies only to the chat page',
  wallpaperDefault: zh ? '默认' : 'Default',
  wallpaperMist: zh ? '薄雾' : 'Mist',
  wallpaperSunset: zh ? '晚霞' : 'Sunset',
  wallpaperForest: zh ? '森林' : 'Forest',
}

const WALLPAPERS: ChatWallpaper[] = ['default', 'mist', 'sunset', 'forest']
const EFFORTS: ModelSettings['reasoningEffort'][] = ['none', 'low', 'high', 'max']
const tokenLabel = (value: number) => value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`
const wallpaperName = (id: ChatWallpaper) => LABELS[`wallpaper${id[0].toUpperCase()}${id.slice(1)}` as keyof typeof LABELS]

function loadSettings(): SettingsData {
  try {
    return settings.get()
  } catch {
    return { apiKey: '', reasoningEffort: 'high', compactionPercent: 50, wallpaper: 'default' }
  }
}

function Glyph({ children }: { children: ReactNode }) {
  return <span className="set-icon">{children}</span>
}

function Chevron() {
  return <svg className="set-chevron" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function SettingsApp() {
  const [data, setData] = useState<SettingsData>(loadSettings)
  const [page, setPage] = useState<'home' | 'model' | 'wallpaper'>('home')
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
    try {
      settings.saveConfig({ apiKey: data.apiKey, reasoningEffort: data.reasoningEffort, compactionPercent: value })
      setData((current) => ({ ...current, compactionPercent: value }))
      setThreshold(String(value))
      setSaved(LABELS.saved)
    } catch {
      setSaved('')
    }
  }

  const commitWallpaper = (wallpaper: ChatWallpaper) => {
    try {
      settings.setChatWallpaper(wallpaper)
      setData((current) => ({ ...current, wallpaper }))
    } catch {
      setSaved('')
    }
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
            <p className="set-note">{LABELS.keyNote}</p>
            <div className="set-static-row"><span>DeepSeek</span><small>{LABELS.context}</small></div>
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
              <span><strong>{LABELS.compaction}</strong><small>{zh ? `上下文达到 ${tokenLabel(triggerTokens)} 时压缩` : `Compacts when the context reaches ${tokenLabel(triggerTokens)}`}</small></span>
              <label className="set-number"><input type="number" inputMode="numeric" min={1} max={100} value={threshold}
                onChange={(event) => setThreshold(event.target.value)} onBlur={commitModel} /><span>%</span></label>
            </div>
          </div>
        </section>
        <button className="set-save" onClick={commitModel}>{LABELS.save}</button>
      </div>
      {saved && <div className="set-toast">{saved}</div>}
    </div>
  }

  if (page === 'wallpaper') {
    return <div className="set-root">
      <div className="set-scroll" key={page}>
        <h1 className="set-title">{LABELS.wallpaper}</h1>
        <p className="set-page-hint">{LABELS.wallpaperHint}</p>
        <div className="set-wallpaper-grid" role="group" aria-label={LABELS.wallpaper}>
          {WALLPAPERS.map((wallpaper) => <button className={`set-wallpaper${data.wallpaper === wallpaper ? ' selected' : ''}`}
            key={wallpaper} aria-pressed={data.wallpaper === wallpaper} onClick={() => commitWallpaper(wallpaper)} data-testid={`wallpaper-${wallpaper}`}>
            <span className={`set-wallpaper-preview ${wallpaper}`}>
              {data.wallpaper === wallpaper && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7" /></svg>}
            </span>
            <span>{wallpaperName(wallpaper)}</span>
          </button>)}
        </div>
      </div>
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
        <button className="set-row" onClick={() => setPage('wallpaper')} data-testid="settings-wallpaper">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke="currentColor" strokeWidth="1.8" /><path d="m6.5 16 4-4 3 3 2-2 2 2M15.5 8.5h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.wallpaper}</strong><small>{wallpaperName(data.wallpaper)}</small></span>
          <Chevron />
        </button>
      </div>
      <p className="set-footnote">Craft · {zh ? '系统应用' : 'System App'}</p>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<SettingsApp />)
