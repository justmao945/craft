import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import type { AgentDefinitionsSnapshot } from '../agent/agentDefinitions'
import type { DevelopmentSnapshot } from '../shared/development'
import { fetchModelBalance, type ModelBalance } from '../shared/modelBalance'
import { fetchModelUsage, parseModelUsage, type ModelUsage } from '../shared/modelUsage'
import { providerInfo, providerList } from '../shared/providers'
import type { ModelDefinition, ModelPurpose, ModelRoute, ProviderId, WebBackend } from '../shared/providers'
import type { ScheduleTask } from '../shared/schedules'
import type { BuiltInChatWallpaper, ChatWallpaper } from '../shared/wallpapers'

interface ModelProvider {
  id: ProviderId
  name: string
  models: ModelDefinition[]
  capabilities: { web: WebBackend; speech: boolean; balance: boolean; usage: boolean }
}

interface ModelSettings {
  routes: Record<ModelPurpose, ModelRoute>
  apiKeys: Partial<Record<ProviderId, string>>
  compactionPercent: number
  subagentConcurrency: number
}

declare global {
  interface Window {
    CRAFT_CONTEXT?: { appId: string; environment: 'draft' | 'release'; scheduleId?: string; developmentTaskId?: string }
  }
}

const context: NonNullable<Window['CRAFT_CONTEXT']> = window.CRAFT_CONTEXT ?? { appId: 'unknown', environment: 'draft' }

const key = (name: string) => `craft:${context.appId}:${context.environment}:${name}`

const storage = {
  async get<T>(name: string, fallback: T): Promise<T> {
    const value = localStorage.getItem(key(name))
    if (value === null) return fallback
    try {
      return JSON.parse(value) as T
    } catch {
      return fallback
    }
  },
  async set<T>(name: string, value: T): Promise<void> {
    localStorage.setItem(key(name), JSON.stringify(value))
  },
  async remove(name: string): Promise<void> {
    localStorage.removeItem(key(name))
  },
}

const systemInvoke = (action: string, payload = ''): string => {
  const bridge = window.CraftSystem
  if (!bridge) throw new Error('This system API is not available here')
  return bridge.invoke(action, payload)
}

const USAGE_RESULT_EVENT = 'craft:usage-result'
let usageRequestCounter = 0

/** Native Settings requests run outside the WebView so providers without CORS still work. */
function nativeModelUsage(provider: ProviderId): Promise<unknown> {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>()
  if (!window.CraftSystem) {
    reject(new Error('This system API is not available here'))
    return promise
  }
  usageRequestCounter += 1
  const requestId = `usage-${Date.now().toString(36)}-${usageRequestCounter.toString(36)}`
  let settled = false
  let timeout = 0
  const finish = (): boolean => {
    if (settled) return false
    settled = true
    window.clearTimeout(timeout)
    window.removeEventListener(USAGE_RESULT_EVENT, onResult)
    return true
  }
  const onResult = (event: Event) => {
    const detail = (event as CustomEvent<{
      requestId?: unknown
      ok?: unknown
      payload?: unknown
      message?: unknown
      status?: unknown
    }>).detail
    if (!detail || detail.requestId !== requestId) return
    if (!finish()) return
    if (detail.ok === true) {
      resolve(detail.payload)
      return
    }
    const message = typeof detail.message === 'string' && detail.message.trim() !== ''
      ? detail.message.trim()
      : typeof detail.status === 'number'
        ? `Usage request failed (${detail.status})`
        : 'Usage request failed'
    reject(new Error(message))
  }
  timeout = window.setTimeout(() => {
    if (finish()) reject(new Error('Usage request timed out'))
  }, 30000)
  window.addEventListener(USAGE_RESULT_EVENT, onResult)
  try {
    systemInvoke('settings:usage', JSON.stringify({ provider, requestId }))
  } catch (error) {
    if (finish()) reject(error)
  }
  return promise
}

const settings = {
  get() {
    return JSON.parse(systemInvoke('settings:data')) as ModelSettings & { wallpaper: ChatWallpaper }
  },
  /** The provider catalog the Settings App renders; model and capability metadata lives in shared/providers. */
  providers(): ModelProvider[] {
    return providerList().map((provider) => ({
      id: provider.id,
      name: provider.name,
      models: provider.models.map((model) => ({
        id: model.id,
        name: model.name,
        ...(model.description ? { description: model.description } : {}),
        contextWindow: model.contextWindow,
        efforts: [...model.efforts],
        defaultEffort: model.defaultEffort,
      })),
      capabilities: { ...provider.capabilities },
    }))
  },
  /** Read-only prompt/tool definitions for the configured agents; Settings system App only. */
  agents(): AgentDefinitionsSnapshot {
    return JSON.parse(systemInvoke('settings:agents')) as AgentDefinitionsSnapshot
  },
  saveConfig(config: ModelSettings): void {
    systemInvoke('settings:saveConfig', JSON.stringify(config))
  },
  setWallpaper(wallpaper: BuiltInChatWallpaper): void {
    systemInvoke('settings:setWallpaper', JSON.stringify(wallpaper))
  },
  /** Opens the system image picker; the selected wallpaper arrives through craft:wallpaper-picked. */
  pickWallpaper(): void {
    systemInvoke('settings:pickWallpaper')
  },
  /** Opens the selected provider's API key page in the browser. */
  openApiKeyPage(provider: ProviderId): void {
    systemInvoke('settings:openApiKeyPage', JSON.stringify({ provider }))
  },
  permissions() {
    return JSON.parse(systemInvoke('settings:permissions')) as Array<{
      id: 'storage' | 'notifications' | 'battery' | 'background' | 'exactAlarm' | 'microphone' | 'calendar' | 'contacts' | 'location'
      granted: boolean
      state: 'granted' | 'denied' | 'settings'
    }>
  },
  openPermission(id: string): void {
    systemInvoke('settings:openPermission', JSON.stringify({ id }))
  },
  /** Reads the saved key's account balance for a provider that reports one. */
  async balance(provider?: ProviderId): Promise<ModelBalance> {
    const data = settings.get()
    const id = provider ?? data.routes.chat.provider
    return fetchModelBalance(id, data.apiKeys?.[id] ?? '')
  },
  /** Reads the saved key's account usage limits for a provider that reports them. */
  async usage(provider?: ProviderId): Promise<ModelUsage> {
    const data = settings.get()
    const id = provider ?? data.routes.chat.provider
    const info = providerInfo(id)
    if (info.usageTransport === 'native') {
      if (!info.capabilities.usage || !info.usageUrl) {
        throw new Error(`${info.name} does not report usage limits`)
      }
      const payload = await nativeModelUsage(info.id)
      return parseModelUsage(info.id, payload)
    }
    return fetchModelUsage(id, data.apiKeys?.[id] ?? '')
  },
}

let developmentSnapshotRaw: string | undefined
let developmentSnapshotCache: DevelopmentSnapshot | undefined

const development = {
  snapshot() {
    const raw = systemInvoke('development:snapshot')
    if (raw === developmentSnapshotRaw && developmentSnapshotCache) return developmentSnapshotCache
    const parsed = JSON.parse(raw) as DevelopmentSnapshot
    developmentSnapshotRaw = raw
    developmentSnapshotCache = parsed
    return parsed
  },
  /** Set when a chat work card opens one task directly; absent when opening the task list. */
  initialTaskId: context.developmentTaskId,
}

const schedules = {
  /** The user's scheduled tasks and the app's clock; only the first-party schedules App receives them. */
  async list(): Promise<{ now: number; tasks: ScheduleTask[] }> {
    const value = JSON.parse(systemInvoke('schedules:list')) as { now?: number; tasks?: ScheduleTask[] }
    return { now: value.now ?? Date.now(), tasks: value.tasks ?? [] }
  },
}

type AppLifecycleState = 'active' | 'paused'
let lifecycleState: AppLifecycleState = 'active'
const lifecycleListeners = new Set<(state: AppLifecycleState) => void>()
const notifyLifecycle = (state: AppLifecycleState) => {
  if (state === lifecycleState) return
  lifecycleState = state
  for (const listener of [...lifecycleListeners]) {
    try {
      listener(state)
    } catch (error) {
      console.error('lifecycle listener failed', error)
    }
  }
}
window.addEventListener('craft:lifecycle', (event) => {
  const state = (event as CustomEvent<{ state?: unknown }>).detail?.state
  if (state === 'active' || state === 'paused') notifyLifecycle(state)
})
const lifecycle = {
  get state(): AppLifecycleState {
    return lifecycleState
  },
  /** Calls listener now with the current state, then on every host pause/resume transition. */
  subscribe(listener: (state: AppLifecycleState) => void): () => void {
    lifecycleListeners.add(listener)
    try {
      listener(lifecycleState)
    } catch (error) {
      console.error('lifecycle listener failed', error)
    }
    return () => {
      lifecycleListeners.delete(listener)
    }
  },
}

const craftRuntime = {
  React,
  createRootModule: { createRoot },
  jsxRuntime: { Fragment, jsx, jsxs },
  sdk: { storage, schedules, settings, development, lifecycle },
}

window.CraftRuntime = craftRuntime

declare global {
  interface Window {
    CraftRuntime: typeof craftRuntime
    /** Manifest-gated system capability bridge; Apps access it only through @craft/sdk. */
    CraftSystem?: { invoke(action: string, payload?: string): string }
  }
}
