import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { SplashScreen } from '@capacitor/splash-screen'
import { GENERAL_KEY, NEW_GIFT_KEY } from './conversations'
import type { Conversation, Conversations } from './conversations'
import { giftStore } from './native/craft'
import type { AgentConfig, Gift, SessionState, StorageStatus } from './types'

/** Cold start and the UI session: storage authorization is polled until granted, then the saved
 *  gifts, model settings and session are restored. The open conversation, unsent drafts, quick
 *  access and first opens persist from then on; the launch splash hides only over settled content
 *  (the restored session, the authorization gate, or a hard error). */
export function useBootstrap({ active, input, conversations, setActive, setInput, setGifts, setConfig, setOpened, setPinned, showError }: {
  active?: Conversation
  input: string
  conversations: Conversations
  setActive: Dispatch<SetStateAction<Conversation | undefined>>
  setInput: Dispatch<SetStateAction<string>>
  setGifts: (gifts: Gift[]) => void
  setConfig: (config: AgentConfig) => void
  setOpened: (opened: Record<string, number>) => void
  setPinned: (pinned: string[]) => void
  showError: (error: unknown) => void
}) {
  const [storageStatus, setStorageStatus] = useState<StorageStatus>()
  const [storageError, setStorageError] = useState('')
  /** The saved gifts, model settings and session are applied; until then the boot screen stays. */
  const [restored, setRestored] = useState(false)
  // The UI session, written outside render only: the open conversation, unsent drafts, quick access
  // and first opens.
  const sessionRef = useRef<SessionState>({ drafts: {} })
  const sessionReady = useRef(false)

  useEffect(() => {
    if (!(restored || storageError || (storageStatus && !storageStatus.granted))) return
    void SplashScreen.hide({ fadeOutDuration: 0 }).catch(() => {})
  }, [restored, storageStatus, storageError])

  const persistSession = useCallback(() => {
    if (sessionReady.current) void giftStore.saveSession(sessionRef.current)
  }, [])

  const checkStorage = useCallback(async () => {
    try {
      setStorageStatus(await giftStore.getStorageStatus())
      setStorageError('')
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  useEffect(() => {
    if (storageStatus?.granted) return
    const initial = window.setTimeout(() => void checkStorage(), 0)
    const interval = window.setInterval(() => void checkStorage(), 100)
    window.addEventListener('focus', checkStorage)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
      window.removeEventListener('focus', checkStorage)
    }
  }, [checkStorage, storageStatus?.granted])

  useEffect(() => {
    if (!storageStatus?.granted) return
    let alive = true
    void (async () => {
      const [initialGifts, initialConfig, saved] = await Promise.all([
        giftStore.listGifts(), giftStore.getAgentConfig(), giftStore.getSession(),
      ])
      if (!alive) return
      // Sessions saved before conversations were kept apart keep the new-Gift draft under ''.
      const drafts = saved.drafts
      if (drafts[NEW_GIFT_KEY] === undefined && drafts[''] !== undefined) drafts[NEW_GIFT_KEY] = drafts['']
      delete drafts['']
      const opened = saved.opened ?? {}
      const pinned = saved.pinned ?? []
      sessionRef.current = { conversation: saved.conversation, drafts, opened, pinned }
      sessionReady.current = true
      setGifts(initialGifts)
      setConfig(initialConfig)
      setOpened(opened)
      setPinned(pinned)
      // A cold start reopens the conversation that was on screen; without one, the home chat.
      const gift = initialGifts.find((candidate) => candidate.id === saved.conversation)
      const reopened = saved.conversation === GENERAL_KEY ? conversations.general() : gift && conversations.forGift(gift)
      const home = reopened ?? conversations.general()
      setActive(home)
      setInput(drafts[home.key] ?? '')
      void home.load().catch(showError)
      setRestored(true)
    })().catch((error) => {
      // The app continues from its defaults; the toast carries what went wrong.
      showError(error)
      setRestored(true)
    })
    return () => { alive = false }
  }, [conversations, showError, storageStatus?.granted, setActive, setConfig, setGifts, setInput, setOpened, setPinned])

  useEffect(() => {
    sessionRef.current.conversation = active?.gift?.id ?? (active?.isGeneral ? GENERAL_KEY : undefined)
    persistSession()
    // The bound Gift id is a dependency of its own: create_gift changes the conversation's
    // key without replacing the conversation object, and the new key is what a cold start opens.
  }, [active, active?.gift?.id, persistSession])

  useEffect(() => {
    if (!active) return
    sessionRef.current.drafts[active.key] = input
    const timeout = setTimeout(persistSession, 400)
    return () => clearTimeout(timeout)
  }, [input, active, active?.key, persistSession])

  /** The storage gate's authorize button; a refusal or error is reported on the gate itself. */
  const requestSharedStorage = async () => {
    try {
      await giftStore.requestStorageAccess()
      await checkStorage()
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error))
    }
  }

  /** The unsent text of a conversation, restored into its composer. */
  const draftFor = useCallback((key: string): string => sessionRef.current.drafts[key] ?? '', [])

  /** A new-Gift conversation that became a Gift keeps the text being typed under the Gift's key. */
  const adoptDraft = useCallback((gift: Gift) => {
    const drafts = sessionRef.current.drafts
    drafts[gift.id] = drafts[NEW_GIFT_KEY]
    delete drafts[NEW_GIFT_KEY]
  }, [])

  /** The first time a work is opened fixes its place among the recent ones; later opens move nothing. */
  const rememberOpened = useCallback((id: string) => {
    const times = (sessionRef.current.opened ??= {})
    if (times[id]) return
    times[id] = Date.now()
    setOpened({ ...times })
    persistSession()
  }, [setOpened, persistSession])

  /** Quick access, in the order the works were added; persisted with the rest of the session. */
  const savePinned = useCallback((next: string[]) => {
    sessionRef.current.pinned = next
    setPinned(next)
    persistSession()
  }, [setPinned, persistSession])

  /** A removed Gift leaves no unsent text behind. */
  const forgetDraft = useCallback((giftId: string) => {
    delete sessionRef.current.drafts[giftId]
  }, [])

  /** A Gift with nothing left is neither recent nor pinned any more. */
  const forgetOpened = useCallback((giftId: string) => {
    if (sessionRef.current.opened) delete sessionRef.current.opened[giftId]
    savePinned((sessionRef.current.pinned ?? []).filter((id) => id !== giftId))
  }, [savePinned])

  return { storageStatus, storageError, restored, draftFor, adoptDraft, rememberOpened, savePinned, forgetDraft, forgetOpened, requestSharedStorage }
}
