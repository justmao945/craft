import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { settings } from '@craft/sdk'
import type {
  BuiltInChatWallpaper,
  ChatWallpaper,
  ModelPurpose,
  ModelSettings,
  PermissionItem,
  ProviderId,
  SettingsData,
} from '@craft/sdk'
import {
  LABELS,
  errorMessage,
  hasKey,
  loadSettings,
  readBalance,
  readUsage,
  zh,
} from './data'
import type { BalanceState, Page, ProviderReturn, UsageState } from './data'
import { cloneRoutes, loadCatalog } from './model-config'
import { useModelAutosave } from './model-autosave'
import { loadAgentDefinitions } from './agent-definitions'
import { AgentDetailPage } from './agent-detail'
import { AgentModelPage, AgentsPage } from './agents'
import { ProviderDetailPage, ProvidersPage } from './login'
import { HomePage, PermissionsPage, WallpaperPage } from './pages'
import { Toast, providerById } from './ui'
import type { ToastState } from './ui'
import './styles.css'
import './model.css'
import './agents.css'

function SettingsApp() {
  const [boot] = useState(() => {
    const { catalog, catalogFallback } = loadCatalog()
    const { data, settingsFallback } = loadSettings(catalog)
    return { catalog, catalogFallback, data, settingsFallback }
  })
  const { catalog, catalogFallback, settingsFallback } = boot
  const [data, setData] = useState<SettingsData>(boot.data)
  const [page, setPage] = useState<Page>('home')
  const [agentPage, setAgentPage] = useState<ModelPurpose>('chat')
  const [definitions, setDefinitions] = useState(() => loadAgentDefinitions())
  const [providerPage, setProviderPage] = useState<ProviderId>('deepseek')
  const [providerReturn, setProviderReturn] = useState<ProviderReturn>('providers')
  const [toast, setToast] = useState<ToastState | null>(null)
  const [permissions, setPermissions] = useState<PermissionItem[]>([])

  const [keyInput, setKeyInput] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const [keyError, setKeyError] = useState('')
  const [balance, setBalance] = useState<BalanceState>({ status: 'idle' })
  const [usage, setUsage] = useState<UsageState>({ status: 'idle' })
  const balanceSeq = useRef(0)
  const usageSeq = useRef(0)

  const dataRef = useRef(data)
  const updateData = (updater: (current: SettingsData) => SettingsData) => {
    const next = updater(dataRef.current)
    dataRef.current = next
    setData(next)
  }
  const {
    draft,
    modelSave,
    selectRoute,
    changeEffort,
    changeThreshold,
    changeSubagentConcurrency,
    flushModelSave,
    retryModelSave,
  } = useModelAutosave(catalog, boot.data, dataRef, updateData)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 1800)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onPicked = (event: Event) => {
      const wallpaper = (event as CustomEvent<ChatWallpaper>).detail
      if (wallpaper) updateData((current) => ({ ...current, wallpaper }))
    }
    const onPickError = () => setToast({ text: LABELS.pickWallpaperError })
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
    const current = dataRef.current
    const configured = hasKey(current.apiKeys, id)
    balanceSeq.current += 1
    usageSeq.current += 1
    setProviderPage(id)
    setProviderReturn(from)
    setPage('provider')
    setKeyInput(current.apiKeys[id] ?? '')
    setKeyVisible(false)
    setKeyError('')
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
      setToast({ text: LABELS.openLinkError })
    }
  }

  const saveKey = () => {
    const provider = providerById(catalog, providerPage)
    const trimmed = keyInput.trim()
    const current = dataRef.current
    const nextKeys: SettingsData['apiKeys'] = { ...current.apiKeys, [provider.id]: trimmed }
    const payload: ModelSettings = {
      routes: cloneRoutes(current.routes),
      apiKeys: nextKeys,
      compactionPercent: current.compactionPercent,
      subagentConcurrency: current.subagentConcurrency,
    }
    try {
      settings.saveConfig(payload)
      updateData((latest) => ({ ...latest, apiKeys: nextKeys }))
      setKeyInput(trimmed)
      setKeyError('')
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
      setKeyError(errorMessage(error, LABELS.saveFailed))
      setToast({ text: LABELS.saveFailed })
    }
  }

  const openAgents = () => {
    setDefinitions(loadAgentDefinitions())
    setPage('agents')
  }

  const openAgent = (purpose: ModelPurpose) => {
    if (!flushModelSave()) return
    setAgentPage(purpose)
    setPage('agent')
  }

  const goBack = () => {
    if (page === 'provider') {
      setPage(providerReturn)
      return
    }
    if (page === 'agentModel') {
      if (flushModelSave()) setPage('agent')
      return
    }
    if (page === 'agent') {
      if (flushModelSave()) setPage('agents')
      return
    }
    setPage('home')
  }

  useEffect(() => {
    window.craftSystemBack = () => {
      if (page === 'home') return false
      goBack()
      return true
    }
    return () => { delete window.craftSystemBack }
  }, [page, providerReturn])

  const commitWallpaper = (wallpaper: BuiltInChatWallpaper) => {
    try {
      settings.setWallpaper(wallpaper)
      updateData((current) => ({ ...current, wallpaper }))
    } catch (error) {
      setToast({ text: errorMessage(error, LABELS.saveFailed) })
    }
  }

  const pickWallpaper = () => {
    try {
      settings.pickWallpaper()
    } catch (error) {
      setToast({ text: errorMessage(error, LABELS.pickWallpaperError) })
    }
  }

  if (page === 'agents') {
    return <>
      <AgentsPage
        catalog={catalog}
        data={data}
        draft={draft}
        catalogFallback={catalogFallback}
        settingsFallback={settingsFallback}
        definitionsFallback={definitions.definitionsFallback}
        onBack={goBack}
        onOpenAgent={openAgent}
        onLogin={(id) => { if (flushModelSave()) openProvider(id, 'agents') }}
      />
      <Toast toast={toast} />
    </>
  }

  if (page === 'agent') {
    return <>
      <AgentDetailPage
        catalog={catalog}
        apiKeys={data.apiKeys}
        purpose={agentPage}
        route={draft.routes[agentPage]}
        draft={draft}
        save={modelSave}
        catalogFallback={catalogFallback}
        settingsFallback={settingsFallback}
        definitions={definitions.definitions}
        definitionsFallback={definitions.definitionsFallback}
        onBack={goBack}
        onOpenModel={() => setPage('agentModel')}
        onLogin={(id) => { if (flushModelSave()) openProvider(id, 'agent') }}
        onEffort={(effort) => changeEffort(agentPage, effort)}
        onThreshold={changeThreshold}
        onThresholdBlur={() => { flushModelSave() }}
        onSubagentConcurrency={changeSubagentConcurrency}
        onRetry={retryModelSave}
      />
      <Toast toast={toast} />
    </>
  }

  if (page === 'agentModel') {
    return <>
      <AgentModelPage
        catalog={catalog}
        apiKeys={data.apiKeys}
        purpose={agentPage}
        current={draft.routes[agentPage]}
        save={modelSave}
        catalogFallback={catalogFallback}
        onBack={goBack}
        onSelect={(route) => selectRoute(agentPage, route)}
        onLogin={(id) => { if (flushModelSave()) openProvider(id, 'agentModel') }}
        onRetry={retryModelSave}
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
        balance={balance}
        usage={usage}
        catalogFallback={catalogFallback}
        settingsFallback={settingsFallback}
        onBack={goBack}
        onKeyChange={(value) => { setKeyInput(value); setKeyError('') }}
        onToggleVisible={() => setKeyVisible((value) => !value)}
        onClear={() => { setKeyInput(''); setKeyError('') }}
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
            setToast({ text: errorMessage(error, zh ? '无法打开系统设置' : 'Could not open system settings') })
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
      onNavigate={(next) => { if (next === 'agents') openAgents(); else setPage(next) }}
    />
    <Toast toast={toast} />
  </>
}

createRoot(document.getElementById('root')!).render(<SettingsApp />)
