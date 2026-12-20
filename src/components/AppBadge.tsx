import type { AppGlyphComponent } from './AppGlyph'

export type AppBadgeIcon = AppGlyphComponent | string

/** An App tile: a built-in geometric glyph or the App's initial on its tone. */
export function AppBadge({ icon: Icon, tone, size = 40 }: { icon: AppBadgeIcon; tone: string; size?: number }) {
  return <span className={`app-badge tone-${tone}`} style={{ width: size, height: size }} aria-hidden="true">
    {typeof Icon === 'string'
      ? <span className="app-badge-letter" style={{ fontSize: Math.round(size * 0.43) }}>{Icon}</span>
      : <Icon size={size} />}
  </span>
}
