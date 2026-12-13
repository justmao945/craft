import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

type Pane = 'desktop' | 'chat' | 'tasks'
interface Localized { zh: string; en: string }
interface WallpaperConfig { unified: boolean; desktop: string; chat: string; tasks: string }
interface SettingsData {
  apiKey: string
  reasoningEffort: 'none' | 'low' | 'high' | 'max'
  compactionPercent: number
  wallpaper: WallpaperConfig
  wallpapers?: { id: string; thumb: string }[]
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
  settings: zh ? '设置' : 'Settings',
  wallpaper: zh ? '壁纸' : 'Wallpaper',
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
  unified: zh ? '三栏同一壁纸' : 'One wallpaper for all panes',
  unifiedHint: zh ? '关闭后可分别设置桌面、聊天和开发' : 'Turn off to set desktop, chat and development separately',
  chooseAll: zh ? '选择壁纸' : 'Choose a wallpaper',
  chooseOne: zh ? '为{pane}选择壁纸' : 'Choose for {pane}',
  desktop: zh ? '桌面' : 'Desktop',
  chat: zh ? '聊天' : 'Chat',
  tasks: zh ? '开发' : 'Development',
  back: zh ? '返回' : 'Back',
  effortNone: zh ? '关闭' : 'Off',
  effortLow: zh ? '低' : 'Low',
  effortHigh: zh ? '高' : 'High',
  effortMax: zh ? '最高' : 'Max',
}

const WALLPAPER_NAMES: Record<string, Localized> = {
  starlight: { zh: '星夜', en: 'Starlight' },
  forest: { zh: '林间', en: 'Forest' },
  ocean: { zh: '海面', en: 'Ocean' },
  sunset: { zh: '日落', en: 'Sunset' },
  lake: { zh: '山湖', en: 'Lake' },
  ink: { zh: '墨彩', en: 'Ink' },
}
const WALLPAPER_ORDER = ['starlight', 'ocean', 'forest', 'lake', 'sunset', 'ink']
const PANES: Pane[] = ['desktop', 'chat', 'tasks']
const EFFORTS: SettingsData['reasoningEffort'][] = ['none', 'low', 'high', 'max']

const wallpaperName = (id: string) => (WALLPAPER_NAMES[id] ?? { zh: id, en: id })[zh ? 'zh' : 'en']
const paneLabel = (pane: Pane) => LABELS[pane]
const tokenLabel = (value: number) => value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`

function loadSettings(): SettingsData {
  try {
    const raw = window.CraftSystem?.invoke('settings:data', '')
    if (raw) return JSON.parse(raw) as SettingsData
  } catch {}
  return {
    apiKey: '',
    reasoningEffort: 'high',
    compactionPercent: 30,
    wallpaper: { unified: true, desktop: 'starlight', chat: 'starlight', tasks: 'starlight' },
    wallpapers: [],
  }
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

function Back({ onClick }: { onClick: () => void }) {
  return <button className="set-back" aria-label={LABELS.back} onClick={onClick}>
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14.5 5-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </button>
}

function Header({ title, onBack }: { title: string; onBack?: () => void }) {
  return <header className="set-header">
    {onBack ? <Back onClick={onBack} /> : <span className="set-spacer" />}
    <h1>{title}</h1>
    <span className="set-spacer" />
  </header>
}

function SettingsApp() {
  const [data, setData] = useState<SettingsData>(() => loadSettings())
  const [page, setPage] = useState<'home' | 'model' | 'wallpaper'>('home')
  const [pane, setPane] = useState<Pane>('desktop')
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

  const thumbs = new Map((data.wallpapers ?? []).map((item) => [item.id, item.thumb]))
  const currentId = data.wallpaper.unified ? data.wallpaper.desktop : data.wallpaper[pane]
  const orderedWallpapers = [...(data.wallpapers ?? [])].sort((a, b) => {
    const ai = WALLPAPER_ORDER.indexOf(a.id)
    const bi = WALLPAPER_ORDER.indexOf(b.id)
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
  })
  const background = thumbs.get(currentId) ?? thumbs.get('starlight')
  const rootStyle = background ? { '--set-wallpaper': `url(${background})` } as CSSProperties : undefined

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

  const commitWallpaper = (next: WallpaperConfig) => {
    setData({ ...data, wallpaper: next })
    invoke('settings:saveWallpaper', JSON.stringify(next))
  }

  const choose = (id: string) => {
    const config = data.wallpaper
    commitWallpaper(config.unified
      ? { ...config, desktop: id, chat: id, tasks: id }
      : { ...config, [pane]: id })
  }

  const toggleUnified = () => {
    const config = data.wallpaper
    const id = config[pane]
    commitWallpaper(config.unified
      ? { ...config, unified: false }
      : { unified: true, desktop: id, chat: id, tasks: id })
  }

  if (page === 'model') {
    const windowTokens = 1_000_000
    const triggerTokens = Math.round(windowTokens * (Number(threshold) || data.compactionPercent) / 100)
    return <div className="set-root" style={rootStyle}>
      <div className="set-wall" aria-hidden="true" />
      <Header title={LABELS.model} onBack={() => setPage('home')} />
      <div className="set-scroll">
        <section className="set-group">
          <p className="set-group-title">{LABELS.service}</p>
          <div className="set-card set-fields">
            <label className="set-field">
              <span>{LABELS.apiKey}</span>
              <input type="password" autoComplete="off" placeholder="sk-…" value={data.apiKey}
                onChange={(event) => setData({ ...data, apiKey: event.target.value })} />
            </label>
            <p className="set-note">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 5 6v6c0 4.4 2.9 7.8 7 9 4.1-1.2 7-4.6 7-9V6l-7-3Z" stroke="currentColor" strokeWidth="1.8" /><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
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

  if (page === 'wallpaper') {
    const config = data.wallpaper
    return <div className="set-root" style={rootStyle}>
      <div className="set-wall" aria-hidden="true" />
      <Header title={LABELS.wallpaper} onBack={() => setPage('home')} />
      <div className="set-scroll">
        <div className="set-card set-panes">
          <div className="set-pane-grid">
            {PANES.map((item) => <button key={item} className={`set-pane${config.unified || pane === item ? ' selected' : ''}`}
              disabled={config.unified} onClick={() => setPane(item)}>
              <span style={{ backgroundImage: `url(${thumbs.get(config[item]) ?? thumbs.get('starlight') ?? ''})` }} />
              <small>{paneLabel(item)}</small>
            </button>)}
          </div>
          <button className="set-switch-row" role="switch" aria-checked={config.unified} onClick={toggleUnified}>
            <span><strong>{LABELS.unified}</strong><small>{LABELS.unifiedHint}</small></span>
            <span className={`set-switch${config.unified ? ' on' : ''}`} aria-hidden="true"><i /></span>
          </button>
        </div>
        <section className="set-group">
          <p className="set-group-title">{config.unified ? LABELS.chooseAll : LABELS.chooseOne.replace('{pane}', paneLabel(pane))}</p>
          <div className="set-card set-picker">
            <div className="set-wall-grid">
              {orderedWallpapers.map((item) => {
                const selected = (config.unified ? config.desktop : config[pane]) === item.id
                return <button key={item.id} className={`set-wall-option${selected ? ' selected' : ''}`} onClick={() => choose(item.id)}>
                  <img src={item.thumb} alt="" />
                  <span>{wallpaperName(item.id)}</span>
                  {selected && <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></i>}
                </button>
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  }

  const wallpaperNameNow = wallpaperName(data.wallpaper.unified ? data.wallpaper.desktop : data.wallpaper[pane])
  const modelReady = !!data.apiKey
  return <div className="set-root" style={rootStyle}>
    <div className="set-wall" aria-hidden="true" />
    <Header title={LABELS.settings} />
    <div className="set-scroll">
      <div className="set-card set-menu">
        <button className="set-row" onClick={() => setPage('wallpaper')}>
          <Glyph><svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.8" /><path d="m6 17 4-4 3 3 2-2 3 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.wallpaper}</strong><small>{wallpaperNameNow}</small></span>
          <Chevron />
        </button>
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
