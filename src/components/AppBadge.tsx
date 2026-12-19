import type { LucideIcon } from 'lucide-react'

export type AppBadgeIcon = LucideIcon | string

/** A plain rounded app badge: a Lucide icon or the App's initial on its tone colour. */
export function AppBadge({ icon: Icon, tone, size = 40 }: { icon: AppBadgeIcon; tone: string; size?: number }) {
  return <span className={`app-badge tone-${tone}`} style={{ width: size, height: size }} aria-hidden="true">
    {typeof Icon === 'string'
      ? <span className="app-badge-letter">{Icon}</span>
      : <Icon size={Math.round(size * 0.52)} strokeWidth={2} />}
  </span>
}
