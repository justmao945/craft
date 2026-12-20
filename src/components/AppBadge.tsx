import type { AppIcon } from '../shared/types'
import type { AppGlyphComponent } from './AppGlyph'

export type AppBadgeIcon = AppGlyphComponent | AppIcon | string

/** An App tile: a compiled custom icon, a built-in glyph, or the App's initial as a fallback. */
export function AppBadge({ icon: Icon, tone, size = 40, progress, active }: {
  icon: AppBadgeIcon
  tone: string
  size?: number
  progress?: number
  active?: boolean
}) {
  const custom = typeof Icon === 'object'
  return <span className={`app-badge tone-${tone}`} style={{ width: size, height: size, background: custom ? Icon.background : undefined }} aria-hidden="true">
    {custom
      ? <img className="app-badge-art" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(Icon.svg)}`} alt="" draggable={false} />
      : typeof Icon === 'string'
        ? <span className="app-badge-letter" style={{ fontSize: Math.round(size * 0.43) }}>{Icon}</span>
        : <Icon size={size} progress={progress} active={active} />}
  </span>
}
