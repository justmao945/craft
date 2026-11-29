import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'

/**
 * Header of the home screen and of secondary pages: a leading control (menu or back), a centered
 * title and trailing controls. Both side columns share one width, so the title stays centered.
 */
export function PageHeader({ title, subtitle, leading, trailing }: {
  title: string
  subtitle?: string
  leading?: ReactNode
  trailing?: ReactNode
}) {
  return <header className="page-header">
    <div className="page-header-side">{leading}</div>
    <div className="page-header-copy">
      <h1>{title}</h1>
      {subtitle && <small>{subtitle}</small>}
    </div>
    <div className="page-header-side end">{trailing}</div>
  </header>
}

/** Back control of a secondary page. */
export function PageBack({ label, onClick }: { label: string; onClick: () => void }) {
  return <button className="page-back" aria-label={label} onClick={onClick}><ChevronLeft size={26} /></button>
}
