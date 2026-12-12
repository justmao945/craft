import type { ReactNode } from 'react'
import type { AppGlyphIcon } from './AppGlyph'
import { AppGlyph } from './AppGlyph'

/** Continuous-curvature (squircle) silhouette shared by every launcher icon, at any size. */
export function SquircleDefs() {
  return <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
    <defs>
      <clipPath id="app-squircle" clipPathUnits="objectBoundingBox">
        <path d="M 0.5 0 C 0.62 0 0.76 0.002 0.85 0.022 C 0.94 0.041 0.96 0.066 0.978 0.13 C 0.997 0.2 1 0.27 1 0.5 C 1 0.73 0.997 0.8 0.978 0.87 C 0.96 0.934 0.94 0.959 0.85 0.978 C 0.76 0.998 0.62 1 0.5 1 C 0.38 1 0.24 0.998 0.15 0.978 C 0.06 0.959 0.04 0.934 0.022 0.87 C 0.003 0.8 0 0.73 0 0.5 C 0 0.27 0.003 0.2 0.022 0.13 C 0.04 0.066 0.06 0.041 0.15 0.022 C 0.24 0.002 0.38 0 0.5 0 Z" />
      </clipPath>
    </defs>
  </svg>
}

/** One launcher app icon: a restrained material squircle. Badges sit outside the silhouette clip. */
export function AppIcon({ tone, badge, children }: { tone: string; badge?: ReactNode; children: ReactNode }) {
  return <span className="app-icon-wrap">
    <span className={`app-icon tone-${tone}`}>{children}</span>
    {badge}
  </span>
}

export interface FolderMemberIcon {
  id: string
  icon: AppGlyphIcon
  tone: string
}

/** A glass folder with a grid of tiny app icons, as on a phone's home screen. Also the merge preview. */
export function FolderIcon({ members, preview = false }: { members: FolderMemberIcon[]; preview?: boolean }) {
  const columns = members.length > 4 ? 3 : 2
  return <span className={`app-icon-wrap${preview ? ' merge-preview' : ''}`}>
    <span className="app-icon app-folder-icon">
      <span className="folder-mini-grid" style={{ gridTemplateColumns: `repeat(${columns}, ${columns === 3 ? 10 : 17}px)` }}>
        {members.slice(0, columns * columns).map(({ id, icon: Icon, tone }) => <span key={id} className={`tone-${tone}`}>
          <AppGlyph icon={Icon} size={columns === 3 ? 7 : 11} />
        </span>)}
      </span>
    </span>
  </span>
}
