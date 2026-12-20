import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import type { DevelopmentSnapshot } from '../shared/development'
import { DEEPSEEK_BALANCE_URL, parseModelBalance, type ModelBalance } from '../shared/modelBalance'
import type { ScheduleTask } from '../shared/schedules'
import type { BuiltInChatWallpaper, ChatWallpaper } from '../shared/wallpapers'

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

const settings = {
  get() {
    return JSON.parse(systemInvoke('settings:data')) as {
      apiKey: string
      reasoningEffort: 'none' | 'low' | 'high' | 'max'
      compactionPercent: number
      wallpaper: ChatWallpaper
    }
  },
  saveConfig(config: { apiKey: string; reasoningEffort: 'none' | 'low' | 'high' | 'max'; compactionPercent: number }): void {
    systemInvoke('settings:saveConfig', JSON.stringify(config))
  },
  setWallpaper(wallpaper: BuiltInChatWallpaper): void {
    systemInvoke('settings:setWallpaper', JSON.stringify(wallpaper))
  },
  /** Opens the system image picker; the selected wallpaper arrives through craft:wallpaper-picked. */
  pickWallpaper(): void {
    systemInvoke('settings:pickWallpaper')
  },
  /** Opens the official DeepSeek page for creating an API key. */
  openApiKeyPage(): void {
    systemInvoke('settings:openApiKeyPage')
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
  async balance(): Promise<ModelBalance> {
    const { apiKey } = settings.get()
    if (!apiKey) throw new Error('Add an API key to see the balance')
    const response = await fetch(DEEPSEEK_BALANCE_URL, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error(`Balance request failed (${response.status})`)
    return parseModelBalance(await response.json())
  },
}

const development = {
  snapshot() {
    return JSON.parse(systemInvoke('development:snapshot')) as DevelopmentSnapshot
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
