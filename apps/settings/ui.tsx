import type { ReactNode } from 'react'
import type { ModelProvider, ModelPurpose, ProviderId } from '@craft/sdk'
import { LABELS } from './data'

export function Chevron() {
  return <svg className="set-chevron" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

export function CheckIcon() {
  return <svg className="set-check" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 10 3 3 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

export function ExternalIcon() {
  return <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3h7v7M13 3 5 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

export function EyeIcon({ off }: { off: boolean }) {
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M3 12s3.2-5.5 9-5.5S21 12 21 12s-3.2 5.5-9 5.5S3 12 3 12Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.7" />
    {off && <path d="m4.5 4.5 15 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
  </svg>
}

export function LockIcon() {
  return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="4.5" y="9" width="11" height="8" rx="2.2" stroke="currentColor" strokeWidth="1.5" />
    <path d="M7 9V7a3 3 0 0 1 6 0v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
}

export function RefreshIcon() {
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.7M20 5v6h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

export function PurposeIcon({ purpose }: { purpose: ModelPurpose }) {
  if (purpose === 'chat') {
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H11l-4 3.5V15H7.5A2.5 2.5 0 0 1 5 12.5v-6Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M9 9h6M9 11.5h3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  }
  if (purpose === 'development') {
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.3 5.5l-2.6 13" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  }
  if (purpose === 'tasks') {
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 7.5V12l3 1.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  }
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="6" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.7" />
    <circle cx="18" cy="6.5" r="2.2" stroke="currentColor" strokeWidth="1.7" />
    <circle cx="18" cy="17.5" r="2.2" stroke="currentColor" strokeWidth="1.7" />
    <path d="M8 11.2 15.9 7.2M8 12.8l7.9 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
}

export function SettingsNav({ title, onBack }: { title: string; onBack?: () => void }) {
  return <header className={`set-nav${onBack ? ' has-back' : ''}`}>
    {onBack && <button type="button" className="set-nav-back" aria-label={LABELS.back} data-testid="nav-back" onClick={onBack}>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m15 5-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>}
    <h1 className="set-nav-title">{title}</h1>
  </header>
}

export function ProviderMark({ provider }: { provider: ModelProvider }) {
  const letter = provider.name.trim().slice(0, 1).toUpperCase() || '?'
  return <span className={`set-provider-mark provider-${provider.id}`} aria-hidden="true">{letter}</span>
}

export function StatusPill({ ready, children }: { ready: boolean; children?: ReactNode }) {
  return <span className={`set-status-pill${ready ? ' ready' : ''}`}>{children ?? (ready ? LABELS.configured : LABELS.notConfigured)}</span>
}

export interface ToastState {
  text: string
  tone: 'ok' | 'error'
}

export function Toast({ toast }: { toast: ToastState | null }) {
  if (!toast) return null
  return <div className={`set-toast${toast.tone === 'error' ? ' error' : ''}`} role="status" data-testid="toast">{toast.text}</div>
}

export function Notice({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warning' | 'error' }) {
  return <div className={`set-notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>
}

export function ConfirmDiscard({
  title,
  hint,
  onSave,
  onDiscard,
  onCancel,
}: {
  title: string
  hint: string
  onSave: () => void
  onDiscard: () => void
  onCancel: () => void
}) {
  return <div className="set-sheet-backdrop" role="presentation" onClick={onCancel}>
    <div className="set-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
      <strong>{title}</strong>
      <p>{hint}</p>
      <div className="set-sheet-actions">
        <button type="button" className="set-sheet-btn primary" onClick={onSave}>{LABELS.saveChanges}</button>
        <button type="button" className="set-sheet-btn danger" onClick={onDiscard}>{LABELS.discard}</button>
        <button type="button" className="set-sheet-btn ghost" onClick={onCancel}>{LABELS.cancel}</button>
      </div>
    </div>
  </div>
}

export function providerById(catalog: ModelProvider[], id: ProviderId, fallbackName = id): ModelProvider {
  return catalog.find((item) => item.id === id) ?? {
    id,
    name: fallbackName,
    models: [],
    capabilities: { web: 'public', speech: false, balance: false, usage: false },
  }
}
