import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { App } from '@capacitor/app'
import { GENERAL_KEY } from './conversations'
import type { Conversation, Conversations } from './conversations'
import { appStore } from '../platform/native'
import type { AgentConfig, AppInfo, SessionState, StorageStatus } from '../shared/types'

/** Cold start and the UI session: storage authorization is polled until granted, then the saved
 *  apps, model settings, assistant draft and history are restored. `restored` means the assistant's
 *  saved messages are in hand, so the first frame that replaces the boot screen is the finished chat. */
export function useBootstrap({ input, conversations, setActive, setInput, setApps, setConfig, showError }: {
  input: string
  conversations: Conversations
  setActive: Dispatch<SetStateAction<Conversation | undefined>>
  setInput: Dispatch<SetStateAction<string>>
  setApps: (apps: AppInfo[]) => void
  setConfig: (config: AgentConfig) => void
  showError: (error: unknown) => void
}) {
  const [storageStatus, setStorageStatus] = useState<StorageStatus>()
  const [storageError, setStorageError] = useState('')
  /** The saved apps, model settings and session are applied; until then the boot screen stays. */
  const [restored, setRestored] = useState(false)
  // The UI session, written outside render only: unsent assistant text.
  const sessionRef = useRef<SessionState>({ drafts: {} })
  const sessionReady = useRef(false)

  const persistSession = useCallback(() => {
    if (sessionReady.current) void appStore.saveSession(sessionRef.current)
  }, [])

  const checkStorage = useCallback(async () => {
    try {
      setStorageStatus(await appStore.getStorageStatus())
      setStorageError('')
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  useEffect(() => {
    if (storageStatus?.granted) return
    let disposed = false
    let handle: { remove(): Promise<void> } | undefined
    const initial = window.setTimeout(() => void checkStorage(), 0)
    // Returning from the system all-files page resumes the Activity; polling is only a fallback.
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void checkStorage()
    }).then((registered) => {
      if (disposed) void registered.remove()
      else handle = registered
    })
    const interval = window.setInterval(() => void checkStorage(), 1000)
    window.addEventListener('focus', checkStorage)
    return () => {
      disposed = true
      window.clearTimeout(initial)
      window.clearInterval(interval)
      window.removeEventListener('focus', checkStorage)
      void handle?.remove()
    }
  }, [checkStorage, storageStatus?.granted])

  useEffect(() => {
    if (!storageStatus?.granted) return
    let alive = true
    void (async () => {
      const [initialApps, initialConfig, saved] = await Promise.all([
        appStore.listApps(), appStore.getAgentConfig('chat'), appStore.getSession(),
      ])
      if (!alive) return
      const drafts = saved.drafts
      sessionRef.current = { drafts }
      sessionReady.current = true
      setApps(initialApps)
      setConfig(initialConfig)
      // The assistant is the only visible conversation; its unsent text is restored with it.
      const home = conversations.general()
      setActive(home)
      setInput(drafts[GENERAL_KEY] ?? '')
      // History before the first frame of chat: the welcome screen never flashes ahead of saved messages.
      await home.load().catch(showError)
      if (!alive) return
      setRestored(true)
      // Resume any App work session whose briefs survived process death before its UI is opened.
      void conversations.resumePending(initialApps).catch(showError)
    })().catch((error) => {
      // The app continues from its defaults; the toast carries what went wrong.
      showError(error)
      setRestored(true)
    })
    return () => { alive = false }
  }, [conversations, showError, storageStatus?.granted, setActive, setConfig, setApps, setInput])


  useEffect(() => {
    sessionRef.current.drafts[GENERAL_KEY] = input
    const timeout = setTimeout(persistSession, 400)
    return () => clearTimeout(timeout)
  }, [input, persistSession])

  /** The storage gate's authorize button; a refusal or error is reported on the gate itself. */
  const requestSharedStorage = async () => {
    try {
      await appStore.requestStorageAccess()
      await checkStorage()
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error))
    }
  }


  /** A removed App leaves no unsent text behind. */
  const forgetDraft = useCallback((appId: string) => {
    delete sessionRef.current.drafts[appId]
  }, [])
  return { storageStatus, storageError, restored, forgetDraft, requestSharedStorage }
}
