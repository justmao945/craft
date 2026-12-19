export const CHAT_WALLPAPERS = ['default', 'mist', 'sunset', 'forest'] as const
export type ChatWallpaper = typeof CHAT_WALLPAPERS[number]

export function isChatWallpaper(value: unknown): value is ChatWallpaper {
  return typeof value === 'string' && (CHAT_WALLPAPERS as readonly string[]).includes(value)
}
