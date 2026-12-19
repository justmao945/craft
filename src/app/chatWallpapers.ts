export const BUILTIN_CHAT_WALLPAPERS = ['default', 'mist', 'sunset', 'forest', 'aurora', 'drift'] as const
export type BuiltInChatWallpaper = typeof BUILTIN_CHAT_WALLPAPERS[number]
export const CHAT_WALLPAPER_IMAGE_URI = 'https://craft.local/__wallpaper__'

export interface WallpaperImage {
  source: 'image'
  uri: typeof CHAT_WALLPAPER_IMAGE_URI
}

export type ChatWallpaper = BuiltInChatWallpaper | WallpaperImage

export function isChatWallpaper(value: unknown): value is ChatWallpaper {
  if (typeof value === 'string') return (BUILTIN_CHAT_WALLPAPERS as readonly string[]).includes(value)
  if (!value || typeof value !== 'object') return false
  const image = value as Partial<WallpaperImage>
  return image.source === 'image' && image.uri === CHAT_WALLPAPER_IMAGE_URI
}
