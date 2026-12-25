import { useEffect, useRef, useState } from 'react'
import { settings } from '@craft/sdk'
import type { ModelProvider, ModelPurpose, ModelRoute, ReasoningEffort, SettingsData } from '@craft/sdk'
import { LABELS, errorMessage, parseThreshold } from './data'
import {
  cloneRoutes,
  draftFromData,
  normalizeSubagentConcurrency,
  normalizedEffort,
  sameRoutes,
} from './model-config'
import type { ModelDraft, ModelSaveState } from './model-config'

type UpdateData = (updater: (current: SettingsData) => SettingsData) => void

/** Agent model and generation edits persist immediately; a valid threshold string coalesces for 400ms until blurred or left. */
export function useModelAutosave(
  catalog: ModelProvider[],
  initialData: SettingsData,
  dataRef: { current: SettingsData },
  updateData: UpdateData,
) {
  const [draft, setDraft] = useState<ModelDraft>(() => draftFromData(initialData))
  const [modelSave, setModelSave] = useState<ModelSaveState>({ status: 'idle' })
  const draftRef = useRef(draft)
  const saveTimer = useRef<number | null>(null)

  const clearSaveTimer = () => {
    if (saveTimer.current === null) return
    window.clearTimeout(saveTimer.current)
    saveTimer.current = null
  }

  const nonThresholdMatchesSaved = (next: ModelDraft) => {
    const saved = dataRef.current
    return normalizeSubagentConcurrency(next.subagentConcurrency) === saved.subagentConcurrency
      && sameRoutes(next.routes, saved.routes)
  }

  const draftMatchesSaved = (next: ModelDraft) =>
    parseThreshold(next.threshold).value === dataRef.current.compactionPercent
    && nonThresholdMatchesSaved(next)

  const updateDraft = (next: ModelDraft) => {
    draftRef.current = next
    setDraft(next)
  }

  const saveDraft = (next: ModelDraft, allowInvalidThreshold = false): boolean => {
    const invalidThreshold = parseThreshold(next.threshold).value === null
    if (invalidThreshold && !allowInvalidThreshold) {
      setModelSave({ status: 'idle' })
      return false
    }
    const current = dataRef.current
    const parsed = parseThreshold(next.threshold)
    const routes = cloneRoutes(next.routes)
    const compactionPercent = parsed.value ?? current.compactionPercent
    const subagentConcurrency = normalizeSubagentConcurrency(next.subagentConcurrency)
    try {
      settings.saveConfig({
        routes: cloneRoutes(routes),
        apiKeys: { ...current.apiKeys },
        compactionPercent,
        subagentConcurrency,
      })
    } catch (error) {
      setModelSave({ status: 'error', error: errorMessage(error, LABELS.saveFailed) })
      return false
    }
    updateData((latest) => ({ ...latest, routes: cloneRoutes(routes), compactionPercent, subagentConcurrency }))
    setModelSave(invalidThreshold ? { status: 'idle' } : { status: 'saved' })
    return true
  }

  const flush = (): boolean => {
    clearSaveTimer()
    const next = draftRef.current
    if (parseThreshold(next.threshold).value === null) {
      if (!nonThresholdMatchesSaved(next)) return saveDraft(next, true)
      setModelSave({ status: 'idle' })
      return true
    }
    if (draftMatchesSaved(next)) {
      setModelSave((current) => current.status === 'error' ? { status: 'idle' } : current)
      return true
    }
    return saveDraft(next)
  }

  const saveNow = (next: ModelDraft) => {
    clearSaveTimer()
    updateDraft(next)
    if (parseThreshold(next.threshold).value === null) {
      if (!nonThresholdMatchesSaved(next)) saveDraft(next, true)
      else setModelSave({ status: 'idle' })
      return
    }
    if (draftMatchesSaved(next)) {
      setModelSave((current) => current.status === 'error' ? { status: 'idle' } : current)
      return
    }
    saveDraft(next)
  }

  useEffect(() => {
    const flushPendingOnExit = () => {
      if (saveTimer.current === null) return
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
      const next = draftRef.current
      const saved = dataRef.current
      const threshold = parseThreshold(next.threshold)
      if (threshold.value === null
        || (threshold.value === saved.compactionPercent
          && sameRoutes(next.routes, saved.routes)
          && normalizeSubagentConcurrency(next.subagentConcurrency) === saved.subagentConcurrency)) return
      try {
        settings.saveConfig({
          routes: cloneRoutes(next.routes),
          apiKeys: { ...saved.apiKeys },
          compactionPercent: threshold.value,
          subagentConcurrency: normalizeSubagentConcurrency(next.subagentConcurrency),
        })
      } catch {
        // The Settings App is unloading, so a failed pending write cannot be retried in UI.
      }
    }
    window.addEventListener('pagehide', flushPendingOnExit)
    return () => {
      window.removeEventListener('pagehide', flushPendingOnExit)
      flushPendingOnExit()
    }
  }, [dataRef])

  const selectRoute = (purpose: ModelPurpose, route: ModelRoute) => {
    const current = draftRef.current
    saveNow({
      ...current,
      routes: {
        ...current.routes,
        [purpose]: { ...route, effort: normalizedEffort(catalog, route, route.effort) },
      },
    })
  }

  const changeEffort = (purpose: ModelPurpose, effort: ReasoningEffort) => {
    const current = draftRef.current
    const route = current.routes[purpose]
    saveNow({
      ...current,
      routes: {
        ...current.routes,
        [purpose]: { ...route, effort: normalizedEffort(catalog, route, effort) },
      },
    })
  }

  const changeThreshold = (threshold: string) => {
    const current = draftRef.current
    if (threshold === current.threshold) return
    const next = { ...current, threshold }
    clearSaveTimer()
    updateDraft(next)
    if (parseThreshold(threshold).value === null) {
      setModelSave((save) => save.status === 'error' ? save : { status: 'idle' })
      return
    }
    if (draftMatchesSaved(next)) {
      setModelSave((save) => save.status === 'error' ? { status: 'idle' } : save)
      return
    }
    setModelSave({ status: 'pending' })
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      const latest = draftRef.current
      if (parseThreshold(latest.threshold).value === null) return
      saveDraft(latest)
    }, 400)
  }

  const changeSubagentConcurrency = (value: number) => {
    const current = draftRef.current
    const subagentConcurrency = normalizeSubagentConcurrency(value)
    if (subagentConcurrency === current.subagentConcurrency) return
    saveNow({ ...current, subagentConcurrency })
  }

  const retry = () => {
    clearSaveTimer()
    saveDraft(draftRef.current, true)
  }

  return {
    draft,
    modelSave,
    selectRoute,
    changeEffort,
    changeThreshold,
    changeSubagentConcurrency,
    flushModelSave: flush,
    retryModelSave: retry,
  }
}
