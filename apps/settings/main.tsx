import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { settings } from '@craft/sdk'
import type {
  BuiltInChatWallpaper,
  ChatWallpaper,
  ModelPurpose,
  ModelRoute,
  ModelSettings,
  PermissionItem,
  ProviderId,
  ReasoningEffort,
  SettingsData,
} from '@craft/sdk'
import {
  LABELS,
  errorMessage,
  hasKey,
  loadSettings,
  parseThreshold,
  readBalance,
  readUsage,
  zh,
} from './data'
import type { BalanceState, Page, ProviderReturn, UsageState } from './data'
import {
  baselineFromData,
  cloneRoutes,
  draftFromData,
  loadCatalog,
  normalizeSubagentConcurrency,
  normalizedEffort,
  sameRoutes,
} from './model-config'
import type { ModelBaseline, ModelDraft } from './model-config'
import { ModelsPage, PurposePickerPage } from './models'
import { ProviderDetailPage, ProvidersPage } from './login'
import { HomePage, PermissionsPage, WallpaperPage } from './pages'
import { ConfirmDiscard, Toast, providerById } from './ui'
import type { ToastState } from './ui'
import './styles.css'
import './model.css'

function SettingsApp() {
  const [boot] = useState(() => {
    const { catalog, catalogFallback } = loadCatalog()
    const { data, settingsFallback } = loadSettings(catalog)
    return { catalog, catalogFallback, data, settingsFallback }
  })
  const { catalog, catalogFallback, settingsFallback } = boot
  const [data, setData] = useState<SettingsData>(boot.data)
  const [page, setPage] = useState<Page>('home')
  const [purposePage, setPurposePage] = useState<ModelPurpose>('chat')
  const [providerPage, setProviderPage] = useState<ProviderId>('deepseek')
  const [providerReturn, setProviderReturn] = useState<ProviderReturn>('providers')
  const [toast, setToast] = useState<ToastState | null>(null)
  const [permissions, setPermissions] = useState<PermissionItem[]>([])

  const [keyInput, setKeyInput] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const [keyError, setKeyError] = useState('')
  const [keySaved, setKeySaved] = useState(false)
  const [balance, setBalance] = useState<BalanceState>({ status: 'idle' })
  const [usage, setUsage] = useState<UsageState>({ status: 'idle' })
  const balanceSeq = useRef(0)
  const usageSeq = useRef(0)

  const [baseline, setBaseline] = useState<ModelBaseline>(() => baselineFromData(boot.data))
  const [draft, setDraft] = useState<ModelDraft>(() => draftFromData(boot.data))
  const [modelError, setModelError] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const thresholdState = parseThreshold(draft.threshold)
  const modelDirty = !sameRoutes(draft.routes, baseline.routes)
    || thresholdState.error
    || thresholdState.value !== baseline.compactionPercent
    || draft.subagentConcurrency !== baseline.subagentConcurrency

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 1800)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onPicked = (event: Event) => {
      const wallpaper = (event as CustomEvent<ChatWallpaper>).detail
      if (wallpaper) setData((current) => ({ ...current, wallpaper }))
    }
    const onPickError = () => setToast({ text: LABELS.pickWallpaperError, tone: 'error' })
    window.addEventListener('craft:wallpaper-picked', onPicked)
    window.addEventListener('craft:wallpaper-pick-error', onPickError)
    return () => {
      window.removeEventListener('craft:wallpaper-picked', onPicked)
      window.removeEventListener('craft:wallpaper-pick-error', onPickError)
    }
  }, [])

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
      if (confirmLeave) {
        setConfirmLeave(false)
        return true
      }
      if (page === 'provider') {
        setPage(providerReturn)
        return true
      }
      if (page === 'purpose') {
        setPage('model')
        return true
      }
      if (page === 'model') {
        if (modelDirty) setConfirmLeave(true)
        else setPage('home')
        return true
      }
      setPage('home')
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [page, providerReturn, modelDirty, confirmLeave])

  const refreshBalance = async (id: ProviderId, configured: boolean) => {
    const provider = providerById(catalog, id)
    const seq = ++balanceSeq.current
    if (!configured || !provider.capabilities.balance) {
      setBalance({ status: configured ? 'idle' : 'empty' })
      return
    }
    setBalance({ status: 'loading' })
    const result = await readBalance(id, configured)
    if (seq === balanceSeq.current) setBalance(result)
  }

  const refreshUsage = async (id: ProviderId, configured: boolean) => {
    const provider = providerById(catalog, id)
    const seq = ++usageSeq.current
    if (!configured || !provider.capabilities.usage) {
      setUsage({ status: configured ? 'idle' : 'empty' })
      return
    }
    setUsage({ status: 'loading' })
    const result = await readUsage(id, configured)
    if (seq === usageSeq.current) setUsage(result)
  }

  const openProvider = (id: ProviderId, from: ProviderReturn) => {
    const provider = providerById(catalog, id)
    const configured = hasKey(data.apiKeys, id)
    balanceSeq.current += 1
    usageSeq.current += 1
    setProviderPage(id)
    setProviderReturn(from)
    setPage('provider')
    setKeyInput(data.apiKeys[id] ?? '')
    setKeyVisible(false)
    setKeyError('')
    setKeySaved(false)
    setBalance(configured && provider.capabilities.balance ? { status: 'loading' } : { status: 'empty' })
    setUsage(configured && provider.capabilities.usage ? { status: 'loading' } : { status: 'empty' })
    if (configured && provider.capabilities.balance) void refreshBalance(id, true)
    if (configured && provider.capabilities.usage) void refreshUsage(id, true)
  }

  const openKeyPage = (provider: ProviderId) => {
    try {
      settings.openApiKeyPage(provider)
      setKeyError('')
    } catch (error) {
      const message = errorMessage(error, LABELS.openLinkError)
      setKeyError(message)
      setToast({ text: LABELS.openLinkError, tone: 'error' })
    }
  }

  const saveKey = () => {
    const provider = providerById(catalog, providerPage)
    const trimmed = keyInput.trim()
    const nextKeys: SettingsData['apiKeys'] = { ...data.apiKeys, [provider.id]: trimmed }
    const payload: ModelSettings = {
      routes: cloneRoutes(data.routes),
      apiKeys: nextKeys,
      compactionPercent: data.compactionPercent,
      subagentConcurrency: data.subagentConcurrency,
    }
    try {
      settings.saveConfig(payload)
      setData((current) => ({ ...current, apiKeys: nextKeys }))
      setKeyInput(trimmed)
      setKeySaved(true)
      setKeyError('')
      setToast({ text: trimmed ? LABELS.keySaved : provider.id === 'kimi-code' ? LABELS.planKeyCleared : LABELS.keyCleared, tone: 'ok' })
      balanceSeq.current += 1
      usageSeq.current += 1
      if (trimmed) {
        if (provider.capabilities.balance) void refreshBalance(provider.id, true)
        else setBalance({ status: 'idle' })
        if (provider.capabilities.usage) void refreshUsage(provider.id, true)
        else setUsage({ status: 'idle' })
      } else {
        setBalance({ status: 'empty' })
        setUsage({ status: 'empty' })
      }
    } catch (error) {
      setKeySaved(false)
      setKeyError(errorMessage(error, LABELS.saveFailed))
      setToast({ text: LABELS.saveFailed, tone: 'error' })
    }
  }

  const openPurpose = (purpose: ModelPurpose) => {
    setPurposePage(purpose)
    setPage('purpose')
  }

  const selectRoute = (route: ModelRoute) => {
    setDraft((current) => ({
      ...current,
      routes: {
        ...current.routes,
        [purposePage]: { ...route, effort: normalizedEffort(catalog, route, route.effort) },
      },
    }))
    setJustSaved(false)
    setModelError('')
  }

  const changeEffort = (effort: ReasoningEffort) => {
    setDraft((current) => {
      const route = current.routes[purposePage]
      return {
        ...current,
        routes: {
          ...current.routes,
          [purposePage]: { ...route, effort: normalizedEffort(catalog, route, effort) },
        },
      }
    })
    setJustSaved(false)
    setModelError('')
  }

  const changeThreshold = (threshold: string) => {
    setDraft((current) => ({ ...current, threshold }))
    setJustSaved(false)
    setModelError('')
  }

  const changeSubagentConcurrency = (value: number) => {
    setDraft((current) => ({ ...current, subagentConcurrency: normalizeSubagentConcurrency(value) }))
    setJustSaved(false)
    setModelError('')
  }

  const saveModels = (): boolean => {
    const parsed = parseThreshold(draft.threshold)
    if (parsed.value === null) {
      setModelError(LABELS.compactionInvalid)
      setToast({ text: LABELS.compactionInvalid, tone: 'error' })
      return false
    }
    const routes = cloneRoutes(draft.routes)
    const compactionPercent = parsed.value
    const subagentConcurrency = normalizeSubagentConcurrency(draft.subagentConcurrency)
    const payload: ModelSettings = {
      routes: cloneRoutes(routes),
      apiKeys: { ...data.apiKeys },
      compactionPercent,
      subagentConcurrency,
    }
    try {
      settings.saveConfig(payload)
      setData((current) => ({ ...current, routes: cloneRoutes(routes), compactionPercent, subagentConcurrency }))
      setBaseline({ routes: cloneRoutes(routes), compactionPercent, subagentConcurrency })
      setDraft({ routes: cloneRoutes(routes), threshold: String(compactionPercent), subagentConcurrency })
      setModelError('')
      setJustSaved(true)
      setToast({ text: LABELS.savedToast, tone: 'ok' })
      return true
    } catch (error) {
      setJustSaved(false)
      setModelError(errorMessage(error, LABELS.saveFailed))
      setToast({ text: LABELS.saveFailed, tone: 'error' })
      return false
    }
  }

  const discardDraft = () => {
    setDraft({
      routes: cloneRoutes(baseline.routes),
      threshold: String(baseline.compactionPercent),
      subagentConcurrency: baseline.subagentConcurrency,
    })
    setJustSaved(false)
    setModelError('')
    setConfirmLeave(false)
  }

  const goBack = () => {
    if (page === 'provider') {
      setPage(providerReturn)
      return
    }
    if (page === 'purpose') {
      setPage('model')
      return
    }
    if (page === 'model') {
      if (modelDirty) setConfirmLeave(true)
      else setPage('home')
      return
    }
    setPage('home')
  }

  const commitWallpaper = (wallpaper: BuiltInChatWallpaper) => {
    try {
      settings.setWallpaper(wallpaper)
      setData((current) => ({ ...current, wallpaper }))
    } catch (error) {
      setToast({ text: errorMessage(error, LABELS.saveFailed), tone: 'error' })
    }
  }

  const pickWallpaper = () => {
    try {
      settings.pickWallpaper()
    } catch (error) {
      setToast({ text: errorMessage(error, LABELS.pickWallpaperError), tone: 'error' })
    }
  }

  if (page === 'model') {
    return <>
      <ModelsPage
        catalog={catalog}
        data={data}
        draft={draft}
        dirty={modelDirty}
        justSaved={justSaved}
        error={modelError}
        catalogFallback={catalogFallback}
        settingsFallback={settingsFallback}
        onBack={goBack}
        onOpenPurpose={openPurpose}
        onOpenLogin={(id) => openProvider(id, 'model')}
        onThreshold={changeThreshold}
        onSubagentConcurrency={changeSubagentConcurrency}
        onSave={saveModels}
      />
      {confirmLeave && <ConfirmDiscard
        title={LABELS.discardTitle}
        hint={LABELS.discardHint}
        onSave={() => { if (saveModels()) { setConfirmLeave(false); setPage('home') } }}
        onDiscard={() => { discardDraft(); setPage('home') }}
        onCancel={() => setConfirmLeave(false)}
      />}
      <Toast toast={toast} />
    </>
  }

  if (page === 'purpose') {
    return <>
      <PurposePickerPage
        catalog={catalog}
        apiKeys={data.apiKeys}
        purpose={purposePage}
        current={draft.routes[purposePage]}
        catalogFallback={catalogFallback}
        onBack={goBack}
        onSelect={selectRoute}
        onEffort={changeEffort}
        onLogin={(id) => openProvider(id, 'purpose')}
      />
      <Toast toast={toast} />
    </>
  }

  if (page === 'providers') {
    return <>
      <ProvidersPage
        catalog={catalog}
        data={data}
        catalogFallback={catalogFallback}
        settingsFallback={settingsFallback}
        onBack={goBack}
        onOpen={(id) => openProvider(id, 'providers')}
      />
      <Toast toast={toast} />
    </>
  }

  if (page === 'provider') {
    const provider = providerById(catalog, providerPage)
    const configured = hasKey(data.apiKeys, provider.id)
    const keyDirty = keyInput.trim() !== (data.apiKeys[provider.id] ?? '').trim()
    return <>
      <ProviderDetailPage
        provider={provider}
        configured={configured}
        keyInput={keyInput}
        keyVisible={keyVisible}
        keyDirty={keyDirty}
        keyError={keyError}
        keySaved={keySaved}
        balance={balance}
        usage={usage}
        catalogFallback={catalogFallback}
        settingsFallback={settingsFallback}
        onBack={goBack}
        onKeyChange={(value) => { setKeyInput(value); setKeySaved(false); setKeyError('') }}
        onToggleVisible={() => setKeyVisible((value) => !value)}
        onClear={() => { setKeyInput(''); setKeySaved(false); setKeyError('') }}
        onSave={saveKey}
        onOpenKeyPage={() => openKeyPage(provider.id)}
        onRefreshBalance={() => void refreshBalance(provider.id, configured)}
        onRefreshUsage={() => void refreshUsage(provider.id, configured)}
      />
      <Toast toast={toast} />
    </>
  }

  if (page === 'permissions') {
    return <>
      <PermissionsPage
        permissions={permissions}
        onBack={goBack}
        onOpen={(id) => {
          try {
            settings.openPermission(id)
          } catch (error) {
            setToast({ text: errorMessage(error, zh ? '无法打开系统设置' : 'Could not open system settings'), tone: 'error' })
          }
        }}
      />
      <Toast toast={toast} />
    </>
  }

  if (page === 'wallpaper') {
    return <>
      <WallpaperPage
        wallpaper={data.wallpaper}
        onBack={goBack}
        onPick={pickWallpaper}
        onSelect={commitWallpaper}
      />
      <Toast toast={toast} />
    </>
  }

  return <>
    <HomePage
      catalog={catalog}
      data={data}
      catalogFallback={catalogFallback}
      settingsFallback={settingsFallback}
      onNavigate={setPage}
    />
    <Toast toast={toast} />
  </>
}

createRoot(document.getElementById('root')!).render(<SettingsApp />)
