import type { Language } from '../shared/i18n'

export type WallpaperPane = 'desktop' | 'chat' | 'tasks'

export interface Wallpaper {
  id: string
  name: { zh: string; en: string }
  /** True when the wallpaper's top is dark and needs light system-bar icons. */
  dark: boolean
}

/**
 * Bundled wallpapers for the three panes. All images come from Unsplash
 * (https://unsplash.com/license): free to use, no permission or attribution required.
 * Source photos, in order:
 *   forest    https://images.unsplash.com/photo-1441974231531-c6227db76b6e
 *   ocean     https://images.unsplash.com/photo-1518837695005-2083093ee35b
 *   sunset    https://images.unsplash.com/photo-1470252649378-9c29740c9fa8
 *   starlight https://images.unsplash.com/photo-1519681393784-d120267933ba
 *   lake      https://images.unsplash.com/photo-1501785888041-af3ef285b470
 *   ink       https://images.unsplash.com/photo-1541701494587-cb58502866ab
 */
export const WALLPAPERS: readonly Wallpaper[] = [
  { id: 'starlight', name: { zh: '星夜', en: 'Starlight' }, dark: true },
  { id: 'forest', name: { zh: '林间', en: 'Forest' }, dark: true },
  { id: 'ocean', name: { zh: '海面', en: 'Ocean' }, dark: true },
  { id: 'sunset', name: { zh: '日落', en: 'Sunset' }, dark: true },
  { id: 'lake', name: { zh: '山湖', en: 'Lake' }, dark: false },
  { id: 'ink', name: { zh: '墨彩', en: 'Ink' }, dark: true },
]

export const DEFAULT_WALLPAPER = 'starlight'
export const WALLPAPER_KEY = 'wallpaper.v1'

export interface WallpaperConfig {
  /** One wallpaper shared by all three panes, or an independent one per pane. */
  unified: boolean
  desktop: string
  chat: string
  tasks: string
}

export const DEFAULT_WALLPAPER_CONFIG: WallpaperConfig = {
  unified: true, desktop: DEFAULT_WALLPAPER, chat: DEFAULT_WALLPAPER, tasks: DEFAULT_WALLPAPER,
}

const ids = new Set(WALLPAPERS.map((wallpaper) => wallpaper.id))
const validId = (value: unknown): value is string => typeof value === 'string' && ids.has(value)

export function normalizeWallpaperConfig(value: unknown): WallpaperConfig {
  if (!value || typeof value !== 'object') return DEFAULT_WALLPAPER_CONFIG
  const saved = value as Partial<WallpaperConfig>
  return {
    unified: saved.unified !== false,
    desktop: validId(saved.desktop) ? saved.desktop : DEFAULT_WALLPAPER,
    chat: validId(saved.chat) ? saved.chat : DEFAULT_WALLPAPER,
    tasks: validId(saved.tasks) ? saved.tasks : DEFAULT_WALLPAPER,
  }
}

/** CSS image value for a pane background. */
export function wallpaperImage(id: string): string {
  return `url("/wallpapers/${id}.webp")`
}

export function wallpaperThumb(id: string): string {
  return `/wallpapers/${id}-thumb.webp`
}

export function wallpaperName(id: string, language: Language): string {
  return (WALLPAPERS.find((wallpaper) => wallpaper.id === id) ?? WALLPAPERS[0]).name[language]
}
