import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AlarmClock, BarChart3, BookOpen, CalendarCheck2, GlassWater, LayoutGrid, Map as MapIcon, Timer } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import './styles.css'

interface Localized { zh: string; en: string }
interface CatalogWork {
  id: string
  icon: string
  tone: string
  author: string
  name: Localized
  description: Localized
  releases: { version: string; date: string }[]
  installed?: boolean
}

declare global {
  interface Window {
    CraftSystem?: {
      invoke(action: string, payload?: string): string
    }
  }
}

const ICONS: Record<string, LucideIcon> = {
  Timer,
  BarChart3,
  CalendarCheck2,
  Map: MapIcon,
  BookOpen,
  GlassWater,
  AlarmClock,
}

const zh = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
const text = {
  title: zh ? '应用商店' : 'App Store',
  search: zh ? '搜索应用' : 'Search apps',
  open: zh ? '打开' : 'Open',
  install: zh ? '安装' : 'Install',
  installing: zh ? '安装中…' : 'Installing…',
  empty: zh ? '没有找到匹配的应用' : 'No matching apps',
}

function loadStore(): CatalogWork[] {
  try {
    const raw = window.CraftSystem?.invoke('store:data', '')
    return raw ? JSON.parse(raw) as CatalogWork[] : []
  } catch {
    return []
  }
}

function StoreApp() {
  const [works, setWorks] = useState<CatalogWork[]>(() => loadStore())
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<string>()

  useEffect(() => {
    const onRefresh = () => {
      setWorks(loadStore())
      setBusyId(undefined)
    }
    window.addEventListener('craft:store-updated', onRefresh)
    return () => window.removeEventListener('craft:store-updated', onRefresh)
  }, [])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return works
    return works.filter((w) =>
      w.name.zh.toLowerCase().includes(needle)
      || w.name.en.toLowerCase().includes(needle)
      || w.description.zh.toLowerCase().includes(needle)
      || w.description.en.toLowerCase().includes(needle))
  }, [works, query])

  const onAction = (work: CatalogWork) => {
    if (busyId) return
    if (!work.installed) setBusyId(work.id)
    window.CraftSystem?.invoke('store:select', JSON.stringify(work.id))
  }

  return <div className="store-root">
    <header className="store-header">
      <h1>{text.title}</h1>
    </header>
    <div className="store-list">
      <div className="store-card">
        {filtered.map((work) => {
          const name = zh ? work.name.zh : work.name.en
          const desc = zh ? work.description.zh : work.description.en
          const version = work.releases[0]?.version ?? ''
          const installing = busyId === work.id
          return <button key={work.id} className="store-row" disabled={installing} onClick={() => onAction(work)}>
            <span className={`store-icon tone-${work.tone}`}>{(() => { const Icon = ICONS[work.icon] ?? LayoutGrid; return <Icon size={25} strokeWidth={2.05} /> })()}</span>
            <span className="store-copy">
              <span className="store-name"><strong>{name}</strong><small>{work.author} · {version}</small></span>
              <span className="store-desc">{desc}</span>
            </span>
            <span className={`store-btn${work.installed ? ' installed' : ''}`}>
              {installing ? text.installing : work.installed ? text.open : text.install}
            </span>
          </button>
        })}
        {filtered.length === 0 && <p className="store-empty">{text.empty}</p>}
      </div>
    </div>
    <label className="store-search">
      <input type="search" value={query} placeholder={text.search} onChange={(e) => setQuery(e.target.value)} />
    </label>
  </div>
}

createRoot(document.getElementById('root')!).render(<StoreApp />)
