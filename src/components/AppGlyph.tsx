import { useId } from 'react'
import type { ComponentType, ReactNode } from 'react'

export type AppGlyphProps = { size?: number; progress?: number; active?: boolean }
export type AppGlyphComponent = ComponentType<AppGlyphProps>

/** One geometric family for the built-in Apps: a 108-unit grid, round caps and a 7-unit stroke. */
function Glyph({ size = 40, children }: { size?: number; children: ReactNode }) {
  return <svg width={size} height={size} viewBox="0 0 108 108" fill="none" stroke="currentColor"
    strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
}

/** Development: a checklist whose brightness and check animation follow overall App development progress. */
export function DevelopmentGlyph({ size, progress, active }: AppGlyphProps) {
  const gradientId = `dev-progress-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const ratio = progress === undefined ? 1 : Math.max(0, Math.min(1, progress / 100))
  const stroke = progress === undefined ? 'currentColor' : `url(#${gradientId})`
  return <Glyph size={size}>
    {progress !== undefined && <defs>
      <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" y1="24" x2="0" y2="88">
        <stop offset="0" stopColor="currentColor" />
        <stop offset={ratio} stopColor="currentColor" />
        <stop offset={ratio} stopColor="currentColor" stopOpacity="0.32" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0.32" />
      </linearGradient>
    </defs>}
    <g className={`development-glyph${active ? ' active' : ''}`} stroke={stroke}>
      <path className="development-check" d="m28 35 6 6 10-12" pathLength="100" />
      <path className="development-row row-1" d="M53 35h25" />
      <path className="development-row row-2" d="M28 57h50" />
      <path className="development-row row-3" d="M28 76h50" />
    </g>
  </Glyph>
}

/** Schedules: an open dial, leaving room for the next run. */
export function SchedulesGlyph({ size }: AppGlyphProps) {
  return <Glyph size={size}>
    <path d="M74 32a28 28 0 1 0 8 20M54 34v22l15 9" />
    <circle cx="54" cy="56" r="3.5" fill="currentColor" stroke="none" />
  </Glyph>
}

/** Settings: the familiar gear, inset to the same optical size as the other geometric glyphs. */
export function SettingsGlyph({ size = 40 }: AppGlyphProps) {
  return <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor"
    strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <g transform="translate(4 4)">
      <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
      <circle cx="12" cy="12" r="3" />
    </g>
  </svg>
}
