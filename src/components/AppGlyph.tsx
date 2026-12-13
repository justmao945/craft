import { AlarmClock, BarChart3, Blocks, BookOpen, CalendarCheck2, GlassWater, Map as MapIcon, Settings, Store, Timer } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

type GlyphKind = 'blocks' | 'store' | 'settings' | 'alarm' | 'timer' | 'chart' | 'calendar' | 'water' | 'book' | 'map'

const kinds = new Map<LucideIcon, GlyphKind>([
  [Blocks, 'blocks'], [Store, 'store'], [Settings, 'settings'], [AlarmClock, 'alarm'],
  [Timer, 'timer'], [BarChart3, 'chart'], [CalendarCheck2, 'calendar'], [GlassWater, 'water'],
  [BookOpen, 'book'], [MapIcon, 'map'],
])

function Gear() {
  return <>
    {Array.from({ length: 8 }, (_, index) => <rect key={index} x="14.45" y="2.2" width="3.1" height="7" rx="1.55" transform={`rotate(${index * 45} 16 16)`} />)}
    <path fillRule="evenodd" d="M16 6a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm0 5.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6Z" />
  </>
}

export type AppGlyphIcon = LucideIcon | string

/** Custom launcher glyphs: rounded solid geometry on one 32px grid, with restrained tonal layers. */
export function AppGlyph({ icon: Icon, size = 28 }: { icon: AppGlyphIcon; size?: number }) {
  if (typeof Icon === 'string') return <span className="app-monogram" style={{ fontSize: Math.round(size * .92) }} aria-hidden="true">{Icon}</span>
  const kind = kinds.get(Icon)
  if (!kind) return <Icon size={size} strokeWidth={2.35} />
  return <svg className="app-glyph" width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
    {kind === 'blocks' && <>
      <rect x="4" y="4" width="10" height="10" rx="3.2" />
      <rect x="18" y="4" width="10" height="10" rx="3.2" opacity=".76" />
      <rect x="4" y="18" width="10" height="10" rx="3.2" opacity=".76" />
      <rect x="18" y="18" width="10" height="10" rx="3.2" />
    </>}
    {kind === 'store' && <>
      <path d="M5 5h22a2 2 0 0 1 2 2v4H3V7a2 2 0 0 1 2-2Z" />
      <path d="M3 12h7v3.5a3.5 3.5 0 0 1-7 0V12Zm12 0h7v3.5a3.5 3.5 0 0 1-7 0V12Zm7 0h7v3.5a3.5 3.5 0 0 1-7 0V12Z" opacity=".78" />
      <path fillRule="evenodd" d="M5 17.2c.6.3 1.3.5 2 .5h18a2 2 0 0 1 2 2V28H5V17.2Zm7 3.5v7.3h6v-7.3h-6Z" />
    </>}
    {kind === 'settings' && <Gear />}
    {kind === 'alarm' && <>
      <path d="M7 3.2 3.4 7.4l2.5 2.2 3.5-4.2L7 3.2Zm18 0-2.4 2.2 3.5 4.2 2.5-2.2L25 3.2Z" />
      <path fillRule="evenodd" d="M16 7a10.5 10.5 0 1 1 0 21 10.5 10.5 0 0 1 0-21Zm0 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Z" />
      <path d="M17 12h-2.4v6.2l5 3 1.2-2-3.8-2.2V12Z" />
    </>}
    {kind === 'timer' && <>
      <path d="M12 2h8v3h-3v3h-2V5h-3V2Z" />
      <path fillRule="evenodd" d="M16 7a10.5 10.5 0 1 1 0 21 10.5 10.5 0 0 1 0-21Zm0 3.2a7.3 7.3 0 1 0 0 14.6 7.3 7.3 0 0 0 0-14.6Z" />
      <path d="m21.9 9.4 2.3 2.2 2-2-2.3-2.2-2 2Zm-5.4 4h-2v6h2v-6Z" />
      <path d="m16.6 13.2 5-4 1.5 1.8-5 4z" />
    </>}
    {kind === 'chart' && <>
      <rect x="4" y="17" width="6" height="11" rx="2.4" opacity=".72" />
      <rect x="13" y="10" width="6" height="18" rx="2.4" opacity=".88" />
      <rect x="22" y="3" width="6" height="25" rx="2.4" />
    </>}
    {kind === 'calendar' && <>
      <path d="M10 2h3v6h-3V2Zm9 0h3v6h-3V2Z" />
      <path fillRule="evenodd" d="M5 6h22a2 2 0 0 1 2 2v20a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm2 5v14a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V11H7Z" />
      <path d="m14.6 21.2-4-4 1.8-1.8 2.2 2.2 5.2-5.3 1.8 1.8-7 7.1Z" opacity=".8" />
    </>}
    {kind === 'water' && <>
      <path fillRule="evenodd" d="M7 3h18a1.5 1.5 0 0 1 1.5 1.6l-2.2 23A2.5 2.5 0 0 1 21.8 30H10.2a2.5 2.5 0 0 1-2.5-2.4l-2.2-23A1.5 1.5 0 0 1 7 3Zm3.1 4.5 1.5 17h8.8l1.5-17H10.1Z" />
      <path d="m11.3 17 1.2-.7c1.2-.7 2.4-.7 3.5 0 1.2.7 2.4.7 3.5 0l.8-.5-.7 8.7h-7.9l-.4-7.5Z" opacity=".68" />
    </>}
    {kind === 'book' && <>
      <path d="M15.5 8C12.8 5.8 9 5 5 5.6A1.5 1.5 0 0 0 3.5 7v18.2c0 1.2 1.2 2 2.3 1.6 3.4-1.2 6.6-.5 9.7 2V8Z" />
      <path d="M16.5 8C19.2 5.8 23 5 27 5.6A1.5 1.5 0 0 1 28.5 7v18.2c0 1.2-1.2 2-2.3 1.6-3.4-1.2-6.6-.5-9.7 2V8Z" opacity=".78" />
    </>}
    {kind === 'map' && <>
      <path d="m3 7 8-3 9 3 8-3a1.5 1.5 0 0 1 1 1.4v19.8c0 .6-.4 1.2-1 1.4l-8 2.4-9-3-8 3a1.5 1.5 0 0 1-2-1.4V8.5C1 7.9 1.8 7.2 3 7Z" opacity=".75" />
      <path d="m11 4 9 3v25l-9-3V4Z" />
      <path d="m20 7 8-3a1.5 1.5 0 0 1 1 1.4v19.8c0 .6-.4 1.2-1 1.4l-8 2.4V7Z" opacity=".48" />
    </>}
  </svg>
}
