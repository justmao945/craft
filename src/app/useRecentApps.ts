import { useCallback, useEffect, useState } from 'react'
import { appSettings } from '../platform/native'

const RECENT_APPS_KEY = 'recentApps.v1'
const RECENT_APPS_LIMIT = 12

/** Ids only, newest first; unknown values from older or damaged settings are ignored. */
function recentIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))].slice(0, RECENT_APPS_LIMIT)
}

/** Durable launch order shared by typed matches and the App launcher. */
export function useRecentApps(showError: (error: unknown) => void, enabled: boolean) {
  const [{ ids, loaded }, setHistory] = useState({ ids: [] as string[], loaded: false })

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void appSettings.get<unknown>(RECENT_APPS_KEY, []).then((stored) => {
      if (cancelled) return
      // A launch made while the read was in flight remains newer than the restored history.
      const restored = recentIds(stored)
      setHistory((current) => ({ ids: recentIds([...current.ids, ...restored]), loaded: true }))
    }).catch(showError)
    return () => { cancelled = true }
  }, [enabled, showError])

  useEffect(() => {
    if (enabled && loaded) void appSettings.set(RECENT_APPS_KEY, ids).catch(showError)
  }, [enabled, ids, loaded, showError])

  const remember = useCallback((id: string) => {
    setHistory((current) => ({ ...current, ids: recentIds([id, ...current.ids]) }))
  }, [])

  return { recentAppIds: ids, rememberRecentApp: remember }
}
