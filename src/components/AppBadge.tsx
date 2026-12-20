import type { LucideIcon } from 'lucide-react'

export type AppBadgeIcon = LucideIcon | string

/** A circular App badge: a Lucide icon or the App's initial on a softly lit tone disc. */
export function AppBadge({ icon: Icon, tone, size = 40 }: { icon: AppBadgeIcon; tone: string; size?: number }) {
  return <span className={`app-badge tone-${tone}`} style={{ width: size, height: size }} aria-hidden="true">
    {typeof Icon === 'string'
      ? <span className="app-badge-letter" style={{ fontSize: Math.round(size * 0.43) }}>{Icon}</span>
      : <Icon size={Math.round(size * 0.48)} strokeWidth={1.9} />}
  </span>
}
