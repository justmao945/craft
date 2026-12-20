import type { ComponentType, ReactNode } from 'react'

export type AppGlyphProps = { size?: number }
export type AppGlyphComponent = ComponentType<AppGlyphProps>

/** One geometric family for the built-in Apps: a 108-unit grid, round caps and a 7-unit stroke. */
function Glyph({ size = 40, children }: AppGlyphProps & { children: ReactNode }) {
  return <svg width={size} height={size} viewBox="0 0 108 108" fill="none" stroke="currentColor"
    strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
}

/** Development: one completed item and the remaining plan. */
export function DevelopmentGlyph({ size }: AppGlyphProps) {
  return <Glyph size={size}><path d="m28 35 6 6 10-12M53 35h25M28 57h50M28 76h50" /></Glyph>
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
