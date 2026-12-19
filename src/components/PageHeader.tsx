import { useState } from 'react'
import { CircleDot, MoreHorizontal } from 'lucide-react'

export interface HeaderMenuItem {
  key: string
  label: string
  onClick: () => void
}

/**
 * WeChat mini-program style navigation: a centered plain title (with an optional subtitle) and a
 * floating capsule at the top right holding the More menu and the Exit button.
 */
export function PageHeader({ title, subtitle, onExit, menu, moreLabel, exitLabel, menuCloseLabel }: {
  title: string
  subtitle?: string
  onExit: () => void
  menu?: HeaderMenuItem[]
  moreLabel: string
  exitLabel: string
  menuCloseLabel: string
}) {
  const [open, setOpen] = useState(false)
  return <header className="page-header">
    <div className="page-header-copy">
      <h1>{title}</h1>
      {subtitle && <small>{subtitle}</small>}
    </div>
    <div className="capsule-nav">
      <button className="capsule-menu" type="button" aria-label={moreLabel} aria-expanded={open}
        onClick={() => setOpen((value) => !value)}><MoreHorizontal size={20} /></button>
      <span className="capsule-divider" aria-hidden="true" />
      <button className="capsule-exit" type="button" aria-label={exitLabel}
        onClick={() => { setOpen(false); onExit() }}><CircleDot size={17} /></button>
    </div>
    {open && <>
      <button className="capsule-backdrop" type="button" aria-label={menuCloseLabel} onClick={() => setOpen(false)} />
      <div className="capsule-dropdown" role="menu">
        {(menu ?? []).map((item) => <button key={item.key} type="button" role="menuitem"
          onClick={() => { setOpen(false); item.onClick() }}>{item.label}</button>)}
      </div>
    </>}
  </header>
}
