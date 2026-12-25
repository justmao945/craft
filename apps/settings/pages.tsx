import type { ReactNode } from 'react'
import type { BuiltInChatWallpaper, ChatWallpaper, ModelProvider, PermissionId, PermissionItem, SettingsData } from '@craft/sdk'
import {
  LABELS,
  PERMISSION_ROWS,
  WALLPAPERS,
  hasKey,
  purposeLabel,
  wallpaperName,
  zh,
} from './data'
import type { Page } from './data'
import { findModel } from './model-config'
import { Chevron, Notice, SettingsNav } from './ui'

function Glyph({ children }: { children: ReactNode }) {
  return <span className="set-icon">{children}</span>
}

interface HomePageProps {
  catalog: ModelProvider[]
  data: SettingsData
  catalogFallback: boolean
  settingsFallback: boolean
  onNavigate: (page: Page) => void
}

export function HomePage({ catalog, data, catalogFallback, settingsFallback, onNavigate }: HomePageProps) {
  const chatFound = findModel(catalog, data.routes.chat)
  const chatModelName = chatFound?.model.name ?? data.routes.chat.model
  const chatReady = hasKey(data.apiKeys, data.routes.chat.provider)
  const configuredProviders = catalog.filter((item) => hasKey(data.apiKeys, item.id)).length
  const agentsSubtitle = zh
    ? `4 个智能体 · ${purposeLabel('chat')}：${chatModelName}${chatReady ? '' : ` · ${LABELS.notConfigured}`}`
    : `4 agents · ${purposeLabel('chat')}: ${chatModelName}${chatReady ? '' : ` · ${LABELS.notConfigured}`}`

  return <div className="set-root">
    <SettingsNav title={LABELS.title} />
    <div className="set-scroll" key="home">
      {catalogFallback && <Notice tone="warning">{LABELS.catalogFallback}</Notice>}
      {settingsFallback && <Notice tone="warning">{LABELS.settingsFallback}</Notice>}
      <div className="set-card set-menu">
        <button type="button" className="set-row" onClick={() => onNavigate('agents')} data-testid="settings-agents">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.8" /><path d="M5.5 19c1.1-3 3.6-4.4 6.5-4.4s5.4 1.4 6.5 4.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><path d="M12 2.2v1.6M4.7 5.4l1.2 1.2M19.3 5.4l-1.2 1.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.agents}</strong><small>{agentsSubtitle}</small></span>
          <Chevron />
        </button>
        <button type="button" className="set-row" onClick={() => onNavigate('providers')} data-testid="settings-providers">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><circle cx="15" cy="9" r="3.2" stroke="currentColor" strokeWidth="1.8" /><path d="m12.6 11.4-7.1 7.1M6.5 15.5l2 2M8.5 13.5l2 2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.providers}</strong><small>{configuredProviders}/{catalog.length} {zh ? '已登录' : 'signed in'}</small></span>
          <Chevron />
        </button>
        <button type="button" className="set-row" onClick={() => onNavigate('wallpaper')} data-testid="settings-wallpaper">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke="currentColor" strokeWidth="1.8" /><path d="m6.5 16 4-4 3 3 2-2 2 2M15.5 8.5h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.wallpaper}</strong><small>{wallpaperName(data.wallpaper)}</small></span>
          <Chevron />
        </button>
        <button type="button" className="set-row" onClick={() => onNavigate('permissions')} data-testid="settings-permissions">
          <Glyph><svg viewBox="0 0 24 24" fill="none"><path d="M12 3 5 6v5c0 4.5 2.8 8 7 10 4.2-2 7-5.5 7-10V6l-7-3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></Glyph>
          <span className="set-row-copy"><strong>{LABELS.permissions}</strong><small>{LABELS.permissionsSubtitle}</small></span>
          <Chevron />
        </button>
      </div>
      <p className="set-footnote">{zh ? '开物' : 'Kaiwu Craft'} · {zh ? '系统应用' : 'System App'}</p>
    </div>
  </div>
}

interface PermissionsPageProps {
  permissions: PermissionItem[]
  onBack: () => void
  onOpen: (id: PermissionId) => void
}

export function PermissionsPage({ permissions, onBack, onOpen }: PermissionsPageProps) {
  const status = new Map(permissions.map((item) => [item.id, item]))
  return <div className="set-root">
    <SettingsNav title={LABELS.permissions} onBack={onBack} />
    <div className="set-scroll" key="permissions">
      <p className="set-page-hint">{LABELS.permissionsHint}</p>
      <div className="set-card set-menu">
        {PERMISSION_ROWS.map((row) => {
          const item = status.get(row.id)
          const state = item?.state ?? 'denied'
          const text = state === 'granted' ? LABELS.granted : state === 'settings' ? LABELS.manual : LABELS.notGranted
          return <button key={row.id} type="button" className="set-row set-permission-row" data-testid={`permission-${row.id}`}
            onClick={() => onOpen(row.id)}>
            <span className={`set-permission-dot ${state}`} aria-hidden="true" />
            <span className="set-row-copy"><strong>{row.title}</strong><small>{row.hint}</small></span>
            <span className={`set-permission-state ${state}`}>{text}</span>
            <Chevron />
          </button>
        })}
      </div>
    </div>
  </div>
}

interface WallpaperPageProps {
  wallpaper: ChatWallpaper
  onBack: () => void
  onPick: () => void
  onSelect: (wallpaper: BuiltInChatWallpaper) => void
}

export function WallpaperPage({ wallpaper, onBack, onPick, onSelect }: WallpaperPageProps) {
  const customWallpaper = typeof wallpaper === 'object' ? wallpaper : null
  return <div className="set-root">
    <SettingsNav title={LABELS.wallpaper} onBack={onBack} />
    <div className="set-scroll" key="wallpaper">
      <p className="set-page-hint">{LABELS.wallpaperHint}</p>
      <div className="set-wallpaper-grid" role="group" aria-label={LABELS.wallpaper}>
        <button type="button" className={`set-wallpaper${customWallpaper ? ' selected' : ''}`} data-testid="wallpaper-custom"
          aria-pressed={!!customWallpaper} onClick={onPick}>
          <span className={`set-wallpaper-preview custom${customWallpaper ? ' image' : ''}`}
            style={customWallpaper ? { backgroundImage: `url("${customWallpaper.uri}")` } : undefined}>
            {customWallpaper
              ? <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7" /></svg>
              : <svg className="set-wallpaper-add" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>}
          </span>
          <span>{LABELS.wallpaperImage}</span>
        </button>
        {WALLPAPERS.map((item) => <button type="button" className={`set-wallpaper${wallpaper === item ? ' selected' : ''}`}
          key={item} aria-pressed={wallpaper === item} onClick={() => onSelect(item)} data-testid={`wallpaper-${item}`}>
          <span className={`set-wallpaper-preview ${item}`}>
            {wallpaper === item && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3 3 7-7" /></svg>}
          </span>
          <span>{wallpaperName(item)}</span>
        </button>)}
      </div>
    </div>
  </div>
}
