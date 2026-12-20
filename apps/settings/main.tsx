import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { settings } from '@craft/sdk'
import type { BuiltInChatWallpaper, ChatWallpaper, ModelBalance, ModelSettings, PermissionId, PermissionItem, SettingsData } from '@craft/sdk'
import './styles.css'

const zh = navigator.language.toLowerCase().startsWith('zh')
const LABELS = {
  title: zh ? '设置' : 'Settings',
  back: zh ? '返回' : 'Back',
  model: zh ? '模型' : 'Model',
  service: zh ? '模型服务' : 'Model service',
  apiKey: 'API Key',
  applyKey: zh ? '申请 API Key' : 'Get API Key',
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
  permissions: zh ? '权限' : 'Permissions',
  permissionsHint: zh ? '点击权限项前往系统设置开启；返回后状态会自动刷新' : 'Tap a permission to open its system setting; status refreshes when you return',
  permissionsSubtitle: zh ? '存储、通知、后台运行与工具权限' : 'Storage, notifications, background access and tools',
  granted: zh ? '已开启' : 'On',
  notGranted: zh ? '未开启' : 'Off',
  manual: zh ? '系统设置' : 'System',
  wallpaper: zh ? '壁纸' : 'Wallpaper',
  wallpaperHint: zh ? '选择静态、动态或手机图片作为聊天背景' : 'Choose a still, animated or device image for the chat background',
  wallpaperDefault: zh ? '默认' : 'Default',
  wallpaperMist: zh ? '薄雾' : 'Mist',
  wallpaperSunset: zh ? '晚霞' : 'Sunset',
  wallpaperForest: zh ? '森林' : 'Forest',
  wallpaperAurora: zh ? '极光' : 'Aurora',
  wallpaperDrift: zh ? '流光' : 'Drift',
  wallpaperImage: zh ? '手机图片' : 'Device image',
  pickWallpaperError: zh ? '无法使用这张图片，请换一张' : 'Could not use that image. Try another one',
  balance: zh ? '账户余额' : 'Account balance',
  balanceLoading: zh ? '读取中…' : 'Loading…',
  balanceEmpty: zh ? '保存 API Key 后显示' : 'Save an API key to see it',
  balanceError: zh ? '获取失败，点击重试' : 'Could not load. Tap to retry',
  balanceUnavailable: zh ? '当前不可用' : 'Currently unavailable',
  balanceAvailable: zh ? '可使用' : 'Available',
  refreshBalance: zh ? '刷新余额' : 'Refresh balance',
}

const PERMISSION_ROWS: Array<{ id: PermissionId; title: string; hint: string }> = [
  { id: 'storage', title: zh ? '所有文件访问' : 'All files access', hint: zh ? '读取和保存聊天、应用源码与截图' : 'Read and save chats, App sources and screenshots' },
  { id: 'notifications', title: zh ? '通知' : 'Notifications', hint: zh ? '后台任务、提醒和定时任务完成通知' : 'Agent runs, reminders and schedule results' },
  { id: 'battery', title: zh ? '忽略电池优化' : 'Ignore battery optimization', hint: zh ? '减少后台任务被系统限制' : 'Reduce system limits on background work' },
  { id: 'background', title: zh ? '自启动与后台运行' : 'Autostart & background', hint: zh ? '部分机型需在应用信息中允许自启动和后台高耗电' : 'Some devices require autostart and background power in App info' },
  { id: 'exactAlarm', title: zh ? '精确闹钟' : 'Exact alarms', hint: zh ? '让定时任务准点触发' : 'Fire scheduled tasks on time' },
  { id: 'microphone', title: zh ? '麦克风' : 'Microphone', hint: zh ? '语音输入和录音' : 'Voice input and recording' },
  { id: 'calendar', title: zh ? '日历' : 'Calendar', hint: zh ? '创建、查询和修改日程' : 'Read and edit calendar events' },
  { id: 'contacts', title: zh ? '联系人' : 'Contacts', hint: zh ? '按姓名或号码查找联系人' : 'Find contacts by name or number' },
  { id: 'location', title: zh ? '位置信息' : 'Location', hint: zh ? '获取当前所在位置' : 'Current device location' },
]
const WALLPAPERS: BuiltInChatWallpaper[] = ['default', 'mist', 'sunset', 'forest', 'aurora', 'drift']
const EFFORTS: ModelSettings['reasoningEffort'][] = ['none', 'low', 'high', 'max']
const tokenLabel = (value: number) => value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`
const wallpaperName = (wallpaper: ChatWallpaper) => typeof wallpaper === 'string'
  ? LABELS[`wallpaper${wallpaper[0].toUpperCase()}${wallpaper.slice(1)}` as keyof typeof LABELS]
  : LABELS.wallpaperImage

type BalanceState = { status: 'idle' | 'loading' | 'empty' | 'error' } | { status: 'ready'; value: ModelBalance }
async function readBalance(): Promise<BalanceState> {
  if (!settings.get().apiKey) return { status: 'empty' }
  try {
    return { status: 'ready', value: await settings.balance() }
  } catch {
    return { status: 'error' }
  }
}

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

function SettingsNav({ title, onBack }: { title: string; onBack?: () => void }) {
  return <header className="set-nav">
    {onBack && <button className="set-nav-back" aria-label={LABELS.back} onClick={onBack}>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m15 5-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>}
    <h1 className="set-nav-title">{title}</h1>
  </header>
}

function SettingsApp() {
  const [data, setData] = useState<SettingsData>(loadSettings)
  const [page, setPage] = useState<'home' | 'model' | 'wallpaper' | 'permissions'>('home')
  const [saved, setSaved] = useState('')
  const [threshold, setThreshold] = useState(String(data.compactionPercent))
  const [balance, setBalance] = useState<BalanceState>({ status: 'idle' })
  const [permissions, setPermissions] = useState<PermissionItem[]>([])

  useEffect(() => {
    const onPicked = (event: Event) => {
      const wallpaper = (event as CustomEvent<ChatWallpaper>).detail
      if (wallpaper) setData((current) => ({ ...current, wallpaper }))
    }
    const onPickError = () => setSaved(LABELS.pickWallpaperError)
    window.addEventListener('craft:wallpaper-picked', onPicked)
    window.addEventListener('craft:wallpaper-pick-error', onPickError)
    return () => {
      window.removeEventListener('craft:wallpaper-picked', onPicked)
      window.removeEventListener('craft:wallpaper-pick-error', onPickError)
    }
  }, [])

  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(''), 1400)
    return () => window.clearTimeout(timer)
  }, [saved])

  useEffect(() => {
    if (page !== 'permissions') return
    const refresh = () => {
      try {
        setPermissions(settings.permissions())
      } catch {
        // Keep the last known list when the host bridge is temporarily unavailable.
      }
    }
    refresh()
    const timer = window.setInterval(refresh, 1000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [page])

  useEffect(() => {
    window.craftSystemBack = () => {
      if (page === 'home') return false
      setPage('home')
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [page])

  const refreshBalance = async () => {
    setBalance({ status: 'loading' })
    setBalance(await readBalance())
  }

  const openModel = () => {
    setPage('model')
    void refreshBalance()
  }

  const commitModel = () => {
    const value = Math.min(100, Math.max(1, Math.round(Number(threshold) || data.compactionPercent)))
    try {
      settings.saveConfig({ apiKey: data.apiKey, reasoningEffort: data.reasoningEffort, compactionPercent: value })
      setData((current) => ({ ...current, compactionPercent: value }))
      setThreshold(String(value))
      setSaved(LABELS.saved)
      void refreshBalance()
    } catch {
      setSaved('')
    }
  }

  const commitWallpaper = (wallpaper: BuiltInChatWallpaper) => {
    try {
      settings.setWallpaper(wallpaper)
      setData((current) => ({ ...current, wallpaper }))
    } catch {
      setSaved('')
    }
  }

  if (page === 'model') {
    const windowTokens = 1_000_000
    const triggerTokens = Math.round(windowTokens * (Number(threshold) || data.compactionPercent) / 100)
    return <div className="set-root">
      <SettingsNav title={LABELS.model} onBack={() => setPage('home')} />
      <div className="set-scroll" key={page}>
        <div className="set-card set-balance" data-testid="model-balance">
          <div className="set-balance-copy">
            <span>{LABELS.balance}</span>
            {balance.status === 'loading' && <small>{LABELS.balanceLoading}</small>}
            {balance.status === 'empty' && <small>{LABELS.balanceEmpty}</small>}
            {balance.status === 'error' && <button onClick={() => void refreshBalance()}>{LABELS.balanceError}</button>}
            {balance.status === 'ready' && <small>{balance.value.available ? LABELS.balanceAvailable : LABELS.balanceUnavailable}</small>}
          </div>
          {balance.status === 'ready' && <strong data-testid="model-balance-value">{balance.value.total}<small>{balance.value.currency}</small></strong>}
          {balance.status !== 'empty' && balance.status !== 'error' && <button className="set-balance-refresh" aria-label={LABELS.refreshBalance} disabled={balance.status === 'loading'} onClick={() => void refreshBalance()}>
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.7M20 5v6h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>}
        </div>
        <section className="set-group">
          <p className="set-group-title">{LABELS.service}</p>
          <div className="set-card set-fields">
            <div className="set-field">
              <div className="set-field-head">
                <span>{LABELS.apiKey}</span>
                <button type="button" className="set-link" onClick={() => settings.openApiKeyPage()}>
                  {LABELS.applyKey}
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3h7v7M13 3 5 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              </div>
              <input type="password" aria-label={LABELS.apiKey} autoComplete="off" placeholder="sk-…" value={data.apiKey}
                onChange={(event) => setData({ ...data, apiKey: event.target.value })} />
            </div>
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

  if (page === 'permissions') {
    const status = new Map(permissions.map((item) => [item.id, item]))
    return <div className="set-root">
      <SettingsNav title={LABELS.permissions} onBack={() => setPage('home')} />
      <div className="set-scroll" key={page}>
        <p className="set-page-hint">{LABELS.permissionsHint}</p>
        <div className="set-card set-menu">
          {PERMISSION_ROWS.map((row) => {
            const item = status.get(row.id)
            const state = item?.state ?? 'denied'
            const text = state === 'granted' ? LABELS.granted : state === 'settings' ? LABELS.manual : LABELS.notGranted
            return <button key={row.id} className="set-row set-permission-row" data-testid={`permission-${row.id}`}
              onClick={() => { try { settings.openPermission(row.id) } catch { setSaved('') } }}>
              <span className={`set-permission-dot ${state}`} aria-hidden="true" />
              <span className="set-row-copy"><strong>{row.title}</strong><small>{row.hint}</small></span>
              <span className={`set-permission-state ${state}`}>{text}</span>
              <Chevron />
            </button>
          })}
        </div>
      </div>
    </div>
  }

  if (page === 'wallpaper') {
    const customWallpaper = typeof data.wallpaper === 'object' ? data.wallpaper : null
    return <div className="set-root">
      <SettingsNav title={LABELS.wallpaper} onBack={() => setPage('home')} />
      <div className="set-scroll" key={page}>
        <p className="set-page-hint">{LABELS.wallpaperHint}</p>
        <div className="set-wallpaper-grid" role="group" aria-label={LABELS.wallpaper}>
          <button className={`set-wallpaper${customWallpaper ? ' selected' : ''}`} data-testid="wallpaper-custom"
            aria-pressed={!!customWallpaper} onClick={() => settings.pickWallpaper()}>
            <span className={`set-wallpaper-preview custom${customWallpaper ? ' image' : ''}`}
              style={customWallpaper ? { backgroundImage: `url("${customWallpaper.uri}")` } : undefined}>
              {customWallpaper
                ? <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7" /></svg>
                : <svg className="set-wallpaper-add" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>}
            </span>
            <span>{LABELS.wallpaperImage}</span>
          </button>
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
    <SettingsNav title={LABELS.title} />
    <div className="set-scroll" key={page}>
      <div className="set-card set-menu">
        <button className="set-row" onClick={openModel}>
          <Glyph><svg viewBox="0 0 24 24" fill="none"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><circle cx="16" cy="7" r="2" stroke="currentColor" strokeWidth="1.8" /><circle cx="8" cy="17" r="2" stroke="currentColor" strokeWidth="1.8" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.model}</strong><small>DeepSeek · {modelReady ? (zh ? '已配置' : 'Configured') : (zh ? '未配置' : 'Not configured')}</small></span>
          <Chevron />
        </button>
        <button className="set-row" onClick={() => setPage('wallpaper')} data-testid="settings-wallpaper">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke="currentColor" strokeWidth="1.8" /><path d="m6.5 16 4-4 3 3 2-2 2 2M15.5 8.5h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.wallpaper}</strong><small>{wallpaperName(data.wallpaper)}</small></span>
          <Chevron />
        </button>
        <button className="set-row" onClick={() => setPage('permissions')} data-testid="settings-permissions">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><path d="M12 3 5 6v5c0 4.5 2.8 8 7 10 4.2-2 7-5.5 7-10V6l-7-3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.permissions}</strong><small>{LABELS.permissionsSubtitle}</small></span>
          <Chevron />
        </button>
      </div>
      <p className="set-footnote">{zh ? '开物' : 'Kaiwu Craft'} · {zh ? '系统应用' : 'System App'}</p>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<SettingsApp />)
