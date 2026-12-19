import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'

/** Page header: a leading back control, the title with an optional subtitle, and trailing controls. */
export function PageHeader({ title, subtitle, leading, trailing }: {
  title: string
  subtitle?: string
  leading?: ReactNode
  trailing?: ReactNode
}) {
  return <header className="page-header">
    {leading && <div className="page-header-leading">{leading}</div>}
    <div className="page-header-copy">
      <h1>{title}</h1>
      {subtitle && <small>{subtitle}</small>}
    </div>
    {trailing && <div className="page-header-trailing">{trailing}</div>}
  </header>
}

/** Back control of a secondary page. */
export function PageBack({ label, onClick }: { label: string; onClick: () => void }) {
  return <button className="page-back" aria-label={label} onClick={onClick}><ChevronLeft size={26} /></button>
}
