import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { DEEPSEEK_BALANCE_URL, parseModelBalance, type ModelBalance } from '../shared/modelBalance'

declare global {
  interface Window {
    CRAFT_CONTEXT?: { appId: string; environment: 'draft' | 'release'; scheduleId?: string }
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

/** One durable scheduled task as the app stores it, with its latest run's outcome. */
export interface CraftScheduleTask {
  id: string
  title: string
  brief: string
  kind: 'reminder' | 'agent'
  runAt: number
  nextRunAt: number
  intervalMinutes: number
  intervalValue: number
  intervalUnit: '' | 'hours' | 'days' | 'months'
  enabled: boolean
  status: 'scheduled' | 'completed' | 'failed'
  createdAt: number
  lastRunAt: number
  lastResult: string
  lastError: string
}

const systemInvoke = (action: string, payload = ''): string => {
  const bridge = window.CraftSystem
  if (!bridge) throw new Error('This system API is not available here')
  return bridge.invoke(action, payload)
}

type BuiltInWallpaper = 'default' | 'mist' | 'sunset' | 'forest' | 'aurora' | 'drift'
type WallpaperImage = { source: 'image'; uri: 'https://craft.local/__wallpaper__' }
type ChatWallpaper = BuiltInWallpaper | WallpaperImage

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
  setWallpaper(wallpaper: BuiltInWallpaper): void {
    systemInvoke('settings:setWallpaper', JSON.stringify(wallpaper))
  },
  /** Opens the system image picker; the selected wallpaper arrives through craft:wallpaper-picked. */
  pickWallpaper(): void {
    systemInvoke('settings:pickWallpaper')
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
    return JSON.parse(systemInvoke('development:snapshot')) as {
      generatedAt?: number
      projects: Array<{
        id: string
        name: string
        state: 'running' | 'queued' | 'idle'
        queued: number
        latestAction: string
        output: string
        todos: Array<{ id: string; content: string; status: 'pending' | 'in_progress' | 'completed' }>
      }>
    }
  },
}

const schedules = {
  /** The user's scheduled tasks and the app's clock; only the first-party schedules App receives them. */
  async list(): Promise<{ now: number; tasks: CraftScheduleTask[] }> {
    const bridge = window.CraftSchedule
    if (!bridge) throw new Error('Schedules are not available here')
    const value = JSON.parse(bridge.list()) as { now?: number; tasks?: CraftScheduleTask[]; error?: string }
    if (value.error) throw new Error(value.error)
    return { now: value.now ?? Date.now(), tasks: value.tasks ?? [] }
  },
}

const craftRuntime = {
  React,
  createRootModule: { createRoot },
  jsxRuntime: { Fragment, jsx, jsxs },
  sdk: { storage, schedules, settings, development },
}

window.CraftRuntime = craftRuntime

declare global {
  interface Window {
    CraftRuntime: typeof craftRuntime
    /** Read-only schedule rows; the host injects it only for the schedules App. */
    CraftSchedule?: { list: () => string }
    /** Manifest-gated system capability bridge; Apps access it only through @craft/sdk. */
    CraftSystem?: { invoke(action: string, payload?: string): string }
  }
}
