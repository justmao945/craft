import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { settings } from '@craft/sdk'
import type { BuiltInChatWallpaper, ChatWallpaper, ModelProvider, PermissionItem, ProviderId, SettingsData } from '@craft/sdk'
import { FALLBACK_PROVIDER, LABELS, PERMISSION_ROWS, WALLPAPERS, formatResetTime, loadSettings, readBalance, readUsage, tokenLabel, wallpaperName, zh } from './data'
import type { BalanceState, UsageState } from './data'
import './styles.css'

type Page = 'home' | 'model' | 'providers' | 'provider' | 'wallpaper' | 'permissions'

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
  const [providers] = useState<ModelProvider[]>(() => {
    try {
      return settings.providers()
    } catch {
      return [FALLBACK_PROVIDER]
    }
  })
  const providerOf = (id: ProviderId): ModelProvider => providers.find((item) => item.id === id) ?? FALLBACK_PROVIDER
  const [page, setPage] = useState<Page>('home')
  const [providerPage, setProviderPage] = useState<ProviderId>('deepseek')
  const [saved, setSaved] = useState('')
  const [threshold, setThreshold] = useState(String(data.compactionPercent))
  const [balance, setBalance] = useState<BalanceState>({ status: 'idle' })
  const [usage, setUsage] = useState<UsageState>({ status: 'idle' })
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
      if (page === 'provider') setPage('providers')
      else setPage('home')
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [page])

  const refreshBalance = async (provider: ProviderId) => {
    if (!providerOf(provider).capabilities.balance) {
      setBalance({ status: 'idle' })
      return
    }
    setBalance({ status: 'loading' })
    setBalance(await readBalance(provider))
  }

  const refreshUsage = async (provider: ProviderId) => {
    if (!providerOf(provider).capabilities.usage) {
      setUsage({ status: 'idle' })
      return
    }
    setUsage({ status: 'loading' })
    setUsage(await readUsage(provider))
  }

  const openProvider = (id: ProviderId) => {
    setProviderPage(id)
    setPage('provider')
    const provider = providerOf(id)
    if (provider.capabilities.balance) void refreshBalance(id)
    else setBalance({ status: 'idle' })
    if (provider.capabilities.usage) void refreshUsage(id)
    else setUsage({ status: 'idle' })
  }

  const selectModel = (next: ModelProvider) => {
    setData((current) => ({
      ...current,
      provider: next.id,
      reasoningEffort: next.efforts.includes(current.reasoningEffort) ? current.reasoningEffort : next.defaultEffort,
    }))
  }

  const commitProviderKey = (id: ProviderId) => {
    const modelProvider = providerOf(data.provider)
    const effort = modelProvider.efforts.includes(data.reasoningEffort) ? data.reasoningEffort : modelProvider.defaultEffort
    try {
      settings.saveConfig({ provider: data.provider, apiKeys: data.apiKeys, reasoningEffort: effort, compactionPercent: data.compactionPercent })
      if (effort !== data.reasoningEffort) setData((current) => ({ ...current, reasoningEffort: effort }))
      setSaved(LABELS.saved)
      const provider = providerOf(id)
      if (provider.capabilities.balance) void refreshBalance(id)
      if (provider.capabilities.usage) void refreshUsage(id)
    } catch {
      setSaved('')
    }
  }

  const commitModel = () => {
    const provider = providerOf(data.provider)
    const effort = provider.efforts.includes(data.reasoningEffort) ? data.reasoningEffort : provider.defaultEffort
    const value = Math.min(100, Math.max(1, Math.round(Number(threshold) || data.compactionPercent)))
    try {
      settings.saveConfig({ provider: data.provider, apiKeys: data.apiKeys, reasoningEffort: effort, compactionPercent: value })
      setData((current) => ({ ...current, reasoningEffort: effort, compactionPercent: value }))
      setThreshold(String(value))
      setSaved(LABELS.saved)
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
    const provider = providerOf(data.provider)
    const hasKey = !!data.apiKeys[data.provider]
    const triggerTokens = Math.round(provider.contextWindow * (Number(threshold) || data.compactionPercent) / 100)
    return <div className="set-root">
      <SettingsNav title={LABELS.model} onBack={() => setPage('home')} />
      <div className="set-scroll" key={page}>
        <section className="set-group">
          <p className="set-group-title">{LABELS.model}</p>
          <div className="set-card set-model-list" role="group" aria-label={LABELS.model}>
            {providers.map((item) => {
              const selected = data.provider === item.id
              return <button key={item.id} className={`set-model-option${selected ? ' active' : ''}`} aria-pressed={selected}
                data-testid={`model-${item.id}`} onClick={() => selectModel(item)}>
                <span className="set-model-copy"><strong>{item.name}</strong><small>{item.model}</small></span>
                {selected && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7" /></svg>}
              </button>
            })}
          </div>
          {!hasKey && <p className="set-page-hint set-model-warning">{LABELS.modelKeyMissing}</p>}
        </section>
        <section className="set-group">
          <p className="set-group-title">{LABELS.generation}</p>
          <div className="set-card set-generation">
            <div className="set-setting">
              <strong>{LABELS.effort}</strong>
              <small>{LABELS.effortHint}</small>
              <div className="set-effort" style={{ gridTemplateColumns: `repeat(${provider.efforts.length}, 1fr)` }} role="group" aria-label={LABELS.effort}>
                {provider.efforts.map((effort) => <button key={effort} className={data.reasoningEffort === effort ? 'active' : ''}
                  data-testid={`effort-${effort}`} onClick={() => setData({ ...data, reasoningEffort: effort })}>{LABELS[`effort${effort[0].toUpperCase()}${effort.slice(1)}` as keyof typeof LABELS]}</button>)}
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

  if (page === 'providers') {
    return <div className="set-root">
      <SettingsNav title={LABELS.providers} onBack={() => setPage('home')} />
      <div className="set-scroll" key={page}>
        <p className="set-page-hint">{LABELS.providerHint}</p>
        <div className="set-card set-menu">
          {providers.map((item) => {
            const configured = !!data.apiKeys[item.id]
            return <button key={item.id} className="set-row set-provider-row" data-testid={`provider-row-${item.id}`}
              onClick={() => openProvider(item.id)}>
              <span className="set-provider-mark" aria-hidden="true">{item.name.slice(0, 1)}</span>
              <span className="set-row-copy"><strong>{item.name}</strong><small>{item.model}</small></span>
              <span className={`set-provider-state${configured ? ' configured' : ''}`}>{configured ? LABELS.configured : LABELS.notConfigured}</span>
              <Chevron />
            </button>
          })}
        </div>
      </div>
    </div>
  }

  if (page === 'provider') {
    const provider = providerOf(providerPage)
    const apiKey = data.apiKeys[provider.id] ?? ''
    const webNote = provider.capabilities.web === 'deepseek' ? LABELS.webDeepSeek : LABELS.webPublic
    const speechNote = provider.capabilities.speech ? LABELS.speechOn : LABELS.speechOff
    return <div className="set-root">
      <SettingsNav title={provider.name} onBack={() => setPage('providers')} />
      <div className="set-scroll" key={`${page}-${provider.id}`}>
        {provider.capabilities.balance && <div className="set-card set-balance" data-testid="model-balance">
          <div className="set-balance-copy">
            <span>{LABELS.balance}</span>
            {balance.status === 'loading' && <small>{LABELS.balanceLoading}</small>}
            {balance.status === 'empty' && <small>{LABELS.balanceEmpty}</small>}
            {balance.status === 'error' && <button onClick={() => void refreshBalance(provider.id)}>{LABELS.balanceError}</button>}
            {balance.status === 'ready' && <small>{balance.value.available ? LABELS.balanceAvailable : LABELS.balanceUnavailable}</small>}
          </div>
          {balance.status === 'ready' && <strong data-testid="model-balance-value">{balance.value.total}<small>{balance.value.currency}</small></strong>}
          {balance.status !== 'empty' && balance.status !== 'error' && <button className="set-balance-refresh" aria-label={LABELS.refreshBalance} disabled={balance.status === 'loading'} onClick={() => void refreshBalance(provider.id)}>
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.7M20 5v6h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>}
        </div>}
        {provider.capabilities.usage && <div className="set-card set-usage" data-testid="model-usage">
          <div className="set-usage-head">
            <span>{LABELS.usage}</span>
            {usage.status === 'loading' && <small>{LABELS.usageLoading}</small>}
            {usage.status === 'empty' && <small>{LABELS.usageEmpty}</small>}
            {usage.status === 'error' && <button onClick={() => void refreshUsage(provider.id)}>{LABELS.usageError}</button>}
            {usage.status === 'ready' && <button className="set-usage-refresh" aria-label={LABELS.refreshUsage} onClick={() => void refreshUsage(provider.id)}>
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.7M20 5v6h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>}
          </div>
          {usage.status === 'ready' && <div className="set-usage-list">
            {usage.value.limits.map((limit) => {
              const percent = Math.max(0, Math.min(100, Math.round(limit.percent)))
              const limited = limit.status === 'rate-limited' || percent >= 100
              const tone = limited ? ' limited' : percent >= 80 ? ' warning' : ''
              const label = limit.id === 'rolling' ? LABELS.usageRolling : limit.id === 'weekly' ? LABELS.usageWeekly : LABELS.usageMonthly
              const reset = zh ? `${formatResetTime(limit.resetsAt)} 重置` : `Resets ${formatResetTime(limit.resetsAt)}`
              return <div className="set-usage-item" key={limit.id} data-testid={`usage-${limit.id}`}>
                <div className="set-usage-line"><strong>{label}</strong><span className={tone.trim()}>{percent}%</span></div>
                <div className="set-usage-bar"><i className={tone.trim()} style={{ width: `${percent}%` }} /></div>
                <small>{limited ? `${LABELS.usageLimited} · ` : ''}{reset}</small>
              </div>
            })}
          </div>}
        </div>}
        <section className="set-group">
          <p className="set-group-title">{LABELS.service}</p>
          <div className="set-card set-fields">
            <div className="set-field">
              <div className="set-field-head">
                <span>{LABELS.apiKey}</span>
                <button type="button" className="set-link" onClick={() => settings.openApiKeyPage(provider.id)}>
                  {LABELS.applyKey}
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3h7v7M13 3 5 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              </div>
              <input type="password" aria-label={LABELS.apiKey} autoComplete="off" placeholder={provider.id === 'deepseek' ? 'sk-…' : 'oc_…'} value={apiKey}
                onChange={(event) => setData({ ...data, apiKeys: { ...data.apiKeys, [provider.id]: event.target.value } })} />
            </div>
            <div className="set-static-row set-model-row">
              <span>{provider.model}</span>
              <small>{tokenLabel(provider.contextWindow)} {zh ? '上下文' : 'context'}</small>
            </div>
          </div>
        </section>
        <p className="set-page-hint set-capability-hint">{webNote} · {speechNote}</p>
        <button className="set-save" onClick={() => commitProviderKey(provider.id)}>{LABELS.save}</button>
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

  const activeProvider = providerOf(data.provider)
  const modelReady = !!data.apiKeys[data.provider]
  const configuredProviders = providers.filter((item) => !!data.apiKeys[item.id]).length
  return <div className="set-root">
    <SettingsNav title={LABELS.title} />
    <div className="set-scroll" key={page}>
      <div className="set-card set-menu">
        <button className="set-row" onClick={() => setPage('model')} data-testid="settings-model">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><circle cx="16" cy="7" r="2" stroke="currentColor" strokeWidth="1.8" /><circle cx="8" cy="17" r="2" stroke="currentColor" strokeWidth="1.8" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.model}</strong><small>{activeProvider.name} · {modelReady ? LABELS.configured : LABELS.notConfigured}</small></span>
          <Chevron />
        </button>
        <button className="set-row" onClick={() => setPage('providers')} data-testid="settings-providers">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><circle cx="15" cy="9" r="3.2" stroke="currentColor" strokeWidth="1.8" /><path d="m12.6 11.4-7.1 7.1M6.5 15.5l2 2M8.5 13.5l2 2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.providers}</strong><small>{configuredProviders}/{providers.length} {zh ? '已登录' : 'signed in'}</small></span>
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
