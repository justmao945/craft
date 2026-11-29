import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowUp, BarChart3, Blocks, BookOpen, CalendarCheck2, Check, ChevronRight,
  FolderGit2, ImagePlus, LayoutGrid, Lightbulb, LoaderCircle, Menu, MoreHorizontal, NotebookPen, Play,
  Rocket, Sparkles, Square, Trash2, Volume2, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { SplashScreen } from '@capacitor/splash-screen'
import { AGENT_ROUND_STATUS_PREFIX, AWAITING_PREVIEW_STATUS, SUBAGENT_STATUS_PREFIX } from './agent/AgentRuntime'
import { COMPACTION_STATUS } from './agent/context'
import { Conversations, GENERAL_KEY, NEW_GIFT_KEY } from './conversations'
import type { Conversation } from './conversations'
import { PageHeader } from './components/PageHeader'
import { Markdown } from './components/Markdown'
import { useBackGesture } from './components/backGesture'
import { CraftMark, QuickGrid, WorkCard } from './components/workBits'
import type { QuickEntry } from './components/workBits'
import { Drawer } from './components/Drawer'
import { ManageSheet } from './components/ManageSheet'
import { VersionsSheet } from './components/VersionsSheet'
import { SquarePage } from './pages/SquarePage'
import { SettingsPage } from './pages/SettingsPage'
import { detectLanguage, followSystemLanguage, isMessageKey, localeOf, translate } from './i18n'
import type { Language, MessageKey } from './i18n'
import { bridge, giftStore, runtime } from './native/craft'
import type { PreviewAction } from './native/craft'
import { squareGiftId, squareWorks } from './square/catalog'
import type { SquareWork } from './square/catalog'
import { fetchSpeech } from './tts'
import type { AgentConfig, Gift, SessionState, Snapshot, StorageStatus } from './types'
import './styles.css'

/** Avatar colours of Gifts that did not come from the Square, in list order. */
const tones = ['mint', 'blue', 'orange', 'lavender'] as const
const workBySquareId = new Map<string, SquareWork>(squareWorks.map((work) => [work.id, work]))

type SuggestionKey = 'suggestion.ledger' | 'suggestion.habit' | 'suggestion.notes' | 'suggestion.think' | 'suggestion.explain' | 'suggestion.write'
type Suggestion = { icon: LucideIcon; key: SuggestionKey; prompt: MessageKey }

const giftSuggestions: readonly Suggestion[] = [
  { icon: BarChart3, key: 'suggestion.ledger', prompt: 'suggestion.ledger.prompt' },
  { icon: CalendarCheck2, key: 'suggestion.habit', prompt: 'suggestion.habit.prompt' },
  { icon: NotebookPen, key: 'suggestion.notes', prompt: 'suggestion.notes.prompt' },
] as const

const generalSuggestions: readonly Suggestion[] = [
  { icon: Lightbulb, key: 'suggestion.think', prompt: 'suggestion.think.prompt' },
  { icon: BookOpen, key: 'suggestion.explain', prompt: 'suggestion.explain.prompt' },
  { icon: NotebookPen, key: 'suggestion.write', prompt: 'suggestion.write.prompt' },
] as const

export default function App() {
  const [gifts, setGifts] = useState<Gift[]>([])
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [squareOpen, setSquareOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [storageStatus, setStorageStatus] = useState<StorageStatus>()
  const [storageError, setStorageError] = useState('')
  /** The saved gifts, model settings and session are applied; until then the boot screen stays. */
  const [restored, setRestored] = useState(false)
  const [language, setLanguage] = useState<Language>(detectLanguage)
  /** The open conversation. Leaving its screen does not stop its agent. */
  const [active, setActive] = useState<Conversation>()
  const [input, setInput] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [config, setConfig] = useState<AgentConfig>({ apiKey: '', baseUrl: '', model: '', reasoningEffort: 'high', contextWindow: 1_000_000, compactionPercent: 30 })
  const [drawerQuery, setDrawerQuery] = useState('')
  /** Work id → when it was first opened; the recent works of quick access keep this order. */
  const [opened, setOpened] = useState<Record<string, number>>({})
  /** Works the user keeps in quick access: Gift ids or Square work ids. */
  const [pinned, setPinned] = useState<string[]>([])
  /** The quick access panel is on show above the composer. */
  const [quickOpen, setQuickOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [versions, setVersions] = useState<Snapshot[]>([])
  const [versionsOpen, setVersionsOpen] = useState(false)
  /** The Gift whose installed release and development project the manage sheet acts on. */
  const [manageTarget, setManageTarget] = useState<Gift>()
  /** The manage-sheet action armed for its confirming second tap; resets after 3s. */
  const [confirmAction, setConfirmAction] = useState<'uninstall' | 'project'>()
  const [deleting, setDeleting] = useState(false)
  const [rollingBack, setRollingBack] = useState(false)
  const [squareBusy, setSquareBusy] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  /** Assistant message being read aloud, and the one whose speech is being synthesized. */
  const [speakingId, setSpeakingId] = useState<string>()
  const [speechBusyId, setSpeechBusyId] = useState<string>()
  const audioRef = useRef<HTMLAudioElement | undefined>(undefined)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const conversationRef = useRef<HTMLDivElement>(null)
  const pinnedToBottom = useRef(true)
  const installLock = useRef(false)
  /** Gift whose conversation was opened by its preview's Develop item; back returns to that preview. */
  const previewOrigin = useRef<string | undefined>(undefined)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  // The UI session, written outside render only: the open conversation, unsent drafts, quick access and first opens.
  const sessionRef = useRef<SessionState>({ drafts: {} })
  const sessionReady = useRef(false)

  // Hide the launch splash only on settled content: the saved session applied, the authorization
  // gate, or a hard error; never over an intermediate default screen.
  useEffect(() => {
    if (!(restored || storageError || (storageStatus && !storageStatus.granted))) return
    void SplashScreen.hide({ fadeOutDuration: 0 }).catch(() => {})
  }, [restored, storageStatus, storageError])

  const t = useCallback((key: MessageKey, vars: Record<string, string | number> = {}) => translate(language, key, vars), [language])
  const locale = localeOf(language)
  const showError = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)), [])

  const refreshGifts = useCallback(async () => {
    setGifts(await giftStore.listGifts())
  }, [])

  // A new-Gift conversation that became a Gift keeps the text being typed under the Gift's key.
  const adoptDraft = (gift: Gift) => {
    const drafts = sessionRef.current.drafts
    drafts[gift.id] = drafts[NEW_GIFT_KEY]
    delete drafts[NEW_GIFT_KEY]
  }
  const [conversations] = useState(() => new Conversations())
  useSyncExternalStore(conversations.subscribe, () => conversations.revision)
  const activeGift = active?.gift && (gifts.find((gift) => gift.id === active.gift?.id) ?? active.gift)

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

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])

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
  }, [conversations, showError, storageStatus?.granted])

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

  useEffect(() => {
    if (!confirmAction) return
    const timeout = setTimeout(() => setConfirmAction(undefined), 3000)
    return () => clearTimeout(timeout)
  }, [confirmAction])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!toolsOpen && !versionsOpen && !drawerOpen && !quickOpen && !manageTarget) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setToolsOpen(false)
      setVersionsOpen(false)
      setDrawerOpen(false)
      setQuickOpen(false)
      setManageTarget(undefined)
      setConfirmAction(undefined)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [toolsOpen, versionsOpen, drawerOpen, quickOpen, manageTarget])

  useEffect(() => {
    const composer = composerRef.current
    if (!composer) return
    composer.style.height = 'auto'
    composer.style.height = `${Math.min(composer.scrollHeight, 112)}px`
  }, [input, active])

  // While the reader stays at the bottom, new content keeps it there; scrolling up detaches.
  const onConversationScroll = () => {
    const element = conversationRef.current
    if (!element) return
    pinnedToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
    setAtBottom(pinnedToBottom.current)
  }
  const pinToBottom = useCallback(() => {
    pinnedToBottom.current = true
    setAtBottom(true)
  }, [])
  const scrollToLatest = () => {
    if (conversationRef.current) conversationRef.current.scrollTop = conversationRef.current.scrollHeight
    pinToBottom()
  }
  // Square and settings unmount the conversation screen; a reader at its bottom is taken back there
  // when it returns.
  useLayoutEffect(() => {
    if (!active || !pinnedToBottom.current) return
    const element = conversationRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [active, active?.messages, active?.liveText, active?.status, settingsOpen, squareOpen])
  // The keyboard and the growing composer shrink the history: a reader at its bottom stays there.
  useEffect(() => {
    const element = conversationRef.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (pinnedToBottom.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [active, settingsOpen, squareOpen])
  // Only the conversation on screen may have a preview open over it; see conversations.ts.
  const conversationOpen = !!active && !settingsOpen && !squareOpen && !drawerOpen
  useEffect(() => {
    if (!active) return
    active.setVisible(conversationOpen)
    return () => active.setVisible(false)
  }, [active, conversationOpen])

  useEffect(() => {
    if (activeGift && versionsOpen) void giftStore.listSnapshots(activeGift.id).then(setVersions).catch(showError)
  }, [activeGift, versionsOpen, showError])

  const showConversation = useCallback(async (conversation: Conversation) => {
    setActive(conversation)
    setInput(sessionRef.current.drafts[conversation.key] ?? '')
    setPendingImage(undefined)
    setToolsOpen(false)
    setDrawerOpen(false)
    setSquareOpen(false)
    setQuickOpen(false)
    pinToBottom()
    await conversation.load()
  }, [pinToBottom])

  const newGift = useCallback(() => {
    void showConversation(conversations.fresh()).catch(showError)
  }, [conversations, showError, showConversation])

  const openGift = useCallback((gift: Gift) => {
    void showConversation(conversations.forGift(gift)).catch(showError)
  }, [conversations, showError, showConversation])

  const openGeneral = useCallback(() => {
    previewOrigin.current = undefined
    void showConversation(conversations.general()).catch(showError)
  }, [conversations, showError, showConversation])

  // System back gesture: the overlay or page on top closes first; the Gift conversation's own layer
  // sits with runGift below, and from the home chat the app leaves the foreground.
  useBackGesture(drawerOpen, () => setDrawerOpen(false))
  useBackGesture(settingsOpen, () => setSettingsOpen(false))
  useBackGesture(squareOpen, () => setSquareOpen(false))
  useBackGesture(toolsOpen, () => setToolsOpen(false))
  useBackGesture(versionsOpen, () => setVersionsOpen(false))
  useBackGesture(manageTarget !== undefined, () => { setManageTarget(undefined); setConfirmAction(undefined) })
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(quickOpen, () => setQuickOpen(false))

  const openDrawer = () => {
    composerRef.current?.blur()
    setToolsOpen(false)
    setQuickOpen(false)
    setDrawerOpen(true)
  }

  /** The home chat handed a request to a Gift: its conversation (a new one when unbound) opens and takes it. */
  const startGift = useCallback(async (brief: string, gift?: Gift): Promise<boolean> => {
    const conversation = gift ? conversations.forGift(gift) : conversations.fresh()
    if (conversation.busy) return false
    await showConversation(conversation)
    void conversation.send(brief)
    return true
  }, [conversations, showConversation])

  // Agents report to the app through the store; the report targets are wired once mounted.
  useEffect(() => {
    conversations.connect({ giftsChanged: refreshGifts, bound: adoptDraft, startGift })
  }, [conversations, refreshGifts, startGift])

  const send = (event: FormEvent) => {
    event.preventDefault()
    const prompt = input.trim() || (pendingImage ? t('composer.imagePrompt') : '')
    if ((!input.trim() && !pendingImage) || !active || active.busy) return
    const image = pendingImage
    setInput('')
    setPendingImage(undefined)
    pinToBottom()
    void active.send(prompt, image)
  }

  /** Reads an assistant reply aloud with DeepSeek TTS; a second tap stops the playback. */
  const toggleSpeech = async (id: string, text: string) => {
    audioRef.current?.pause()
    audioRef.current = undefined
    setSpeakingId(undefined)
    if (speakingId === id || speechBusyId) return
    setSpeechBusyId(id)
    try {
      const url = await fetchSpeech(text, config.apiKey)
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onended = () => { setSpeakingId(undefined); audioRef.current = undefined; URL.revokeObjectURL(url) }
      setSpeakingId(id)
      await audio.play()
    } catch (error) {
      setSpeakingId(undefined)
      showError(error)
    } finally {
      setSpeechBusyId(undefined)
    }
  }

  /** The gallery's chosen image becomes the next message's attachment; re-picking replaces it. */
  const pickImage = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setPendingImage(String(reader.result))
    reader.onerror = () => setNotice(t('notice.imageFailed'))
    reader.readAsDataURL(file)
  }

  /** Stops the open conversation's agent; the run then ends with a stopped message. */
  const stopAgent = () => {
    active?.stop()
  }

  const saveSettings = async (event: FormEvent) => {
    event.preventDefault()
    await giftStore.setAgentConfig(config)
    setSettingsOpen(false)
    setNotice(t('notice.configSaved'))
  }

  const rollback = async (snapshot: Snapshot) => {
    if (!active || !activeGift || active.busy || rollingBack) return
    setRollingBack(true)
    try {
      await giftStore.rollback(activeGift.id, snapshot.id)
      setVersions(await giftStore.listSnapshots(activeGift.id))
      await refreshGifts()
      setVersionsOpen(false)
      active.append('assistant', t('rollback.message', { message: snapshot.message }))
    } catch (error) {
      active.append('assistant', error instanceof Error ? error.message : String(error))
    } finally {
      setRollingBack(false)
    }
  }

  /**
   * The manage sheet's two independent actions: uninstall removes only the installed release,
   * deleting the project removes only the sources, history and conversation. A Gift left with
   * neither layer disappears from the registry; its session traces go with it.
   */
  const manageGift = async (gift: Gift, action: 'uninstall' | 'project') => {
    if (deleting) return
    if (conversations.peek(gift.id)?.busy) {
      setNotice(t('notice.stopFirst'))
      return
    }
    if (confirmAction !== action) {
      setConfirmAction(action)
      return
    }
    setDeleting(true)
    try {
      await runtime.closePreview()
      if (action === 'uninstall') await giftStore.uninstallGift(gift.id)
      else await giftStore.deleteWorkspace(gift.id)
      const installed = action === 'project' && !!gift.releaseSnapshotId
      const workspace = action === 'uninstall' && gift.hasWorkspace
      if (!workspace) {
        conversations.remove(gift.id)
        delete sessionRef.current.drafts[gift.id]
        if (previewOrigin.current === gift.id) previewOrigin.current = undefined
        if (active?.gift?.id === gift.id) openGeneral()
      }
      if (!installed && !workspace) {
        if (sessionRef.current.opened) delete sessionRef.current.opened[gift.id]
        const keptPinned = (sessionRef.current.pinned ?? []).filter((id) => id !== gift.id)
        sessionRef.current.pinned = keptPinned
        setPinned(keptPinned)
      }
      setManageTarget(undefined)
      setConfirmAction(undefined)
      setToolsOpen(false)
      await refreshGifts()
      setNotice(t(action === 'uninstall' ? 'notice.uninstalled' : 'notice.projectDeleted', { name: gift.name }))
    } catch (error) {
      showError(error)
    } finally {
      setDeleting(false)
    }
  }

  /** The first time a work is opened fixes its place among the recent ones; later opens move nothing. */
  const rememberOpened = (id: string) => {
    const times = (sessionRef.current.opened ??= {})
    if (times[id]) return
    times[id] = Date.now()
    setOpened({ ...times })
    persistSession()
  }

  /** Opens one of the Gift's builds, the newest by default, and remembers the first time it was opened. */
  const runGift = (gift: Gift, environment: 'release' | 'draft' = gift.releaseSnapshotId ? 'release' : 'draft') => {
    if (environment === 'release' ? !gift.releaseSnapshotId : !gift.hasDraft) return Promise.resolve()
    rememberOpened(gift.id)
    return (environment === 'release' ? runtime.openRelease(gift.id, gift.name) : runtime.openDraft(gift.id, gift.name)).catch(showError)
  }

  // A Gift conversation's back layer: into the running Gift when its preview's Develop item opened
  // the conversation, otherwise home. Registered here, once runGift exists; layers still stack by
  // the order they open, so overlays above it close first.
  useBackGesture(!!active && !active.isGeneral, () => {
    const gift = active?.gift ? gifts.find((candidate) => candidate.id === active.gift?.id) : undefined
    if (gift && previewOrigin.current === gift.id && (gift.releaseSnapshotId || gift.hasDraft)) {
      previewOrigin.current = undefined
      void runGift(gift)
      return
    }
    openGeneral()
  })

  /** Runs a Square work as it is: nothing is added to the Gifts or to the conversations. */
  const runWork = async (work: SquareWork) => {
    if (squareBusy) return
    setSquareBusy(true)
    try {
      const bundle = await work.load()
      await runtime.openWork(squareGiftId(work.id), t(`square.${work.id}.name`), bundle)
      rememberOpened(squareGiftId(work.id))
    } catch (error) {
      showError(error)
    } finally {
      setSquareBusy(false)
    }
  }

  /** Opens the work's sources in a conversation: installs it as a Gift the first time, and
   *  recreates a deleted development workspace from the bundled sources. */
  const developWork = async (work: SquareWork, fromPreview = false) => {
    if (squareBusy || installLock.current) return
    installLock.current = true
    setSquareBusy(true)
    try {
      let gift = gifts.find((candidate) => candidate.squareId === work.id)
      if (!gift) {
        if (!config.apiKey.trim()) throw new Error(t('notice.needModel'))
        const bundle = await work.load()
        gift = await giftStore.installSquareWork({ squareId: work.id, name: t(`square.${work.id}.name`), files: bundle.files, js: bundle.js, css: bundle.css, message: t('square.snapshotMessage') })
        await refreshGifts()
        setNotice(t('notice.installed', { name: gift.name }))
      } else if (!gift.hasWorkspace) {
        const bundle = await work.load()
        gift = await giftStore.restoreSquareWorkspace(gift.id, bundle.files, t('square.snapshotMessage'))
        await refreshGifts()
      }
      await showConversation(conversations.forGift(gift))
      if (fromPreview) previewOrigin.current = gift.id
    } catch (error) {
      showError(error)
    } finally {
      installLock.current = false
      setSquareBusy(false)
    }
  }

  // The preview window's menu reports through the native plugin; the handler lives in a ref so the
  // listener is registered once.
  const previewActionRef = useRef<(action: PreviewAction) => void>(() => {})
  useEffect(() => {
    const registered = bridge.preview.addListener('previewAction', (action) => previewActionRef.current(action))
    return () => { void registered.then((handle) => handle.remove()) }
  }, [])
  useEffect(() => {
    previewActionRef.current = (action) => {
      const gift = gifts.find((candidate) => candidate.id === action.giftId)
      if (action.action === 'develop') {
        if (gift?.hasWorkspace) {
          openGift(gift)
          previewOrigin.current = gift.id
          return
        }
        const work = gift?.squareId ? workBySquareId.get(gift.squareId)
          : squareWorks.find((candidate) => squareGiftId(candidate.id) === action.giftId)
        // Only a Square bundle can recreate sources that were deleted with the project.
        if (work) void developWork(work, true)
        else setNotice(t('notice.noSources'))
        return
      }
      const next = action.action === 'unpin' ? pinned.filter((id) => id !== action.giftId)
        : pinned.includes(action.giftId) ? pinned : [...pinned, action.giftId]
      sessionRef.current.pinned = next
      setPinned(next)
      persistSession()
    }
  })

  const busy = active?.busy ?? false
  const isWelcome = !!active && !active.gift && active.messages.length === 0 && !active.status
  const suggestions = active?.isNew ? giftSuggestions : generalSuggestions
  const composerPlaceholder = activeGift
    ? t('composer.giftPlaceholder')
    : active?.isNew ? t('composer.placeholder') : t('composer.generalPlaceholder')
  const day = (time: number) => new Date(time).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
  const giftStatus = (gift: Gift) => gift.hasDraft ? t('gift.draft')
    : gift.publishedAt ? t('gift.publishedOn', { date: day(gift.publishedAt) })
      : gift.releaseSnapshotId ? t('gift.published') : t('gift.developing')
  const appearanceOf = (gift: Gift) => {
    const work = gift.squareId ? workBySquareId.get(gift.squareId) : undefined
    return { Icon: work?.icon ?? Blocks, tone: work?.tone ?? tones[gifts.indexOf(gift) % tones.length] }
  }
  const statusText = (status: string) => {
    const subagent = status.startsWith(SUBAGENT_STATUS_PREFIX)
    const base = subagent ? status.slice(SUBAGENT_STATUS_PREFIX.length) : status
    const key = `status.${base}`
    return (subagent ? t('status.subagent') : '') + (
      base.startsWith(AGENT_ROUND_STATUS_PREFIX) ? t('status.working')
        : base === COMPACTION_STATUS ? t('status.compacting')
          : isMessageKey(key) ? t(key) : base)
  }
  /** What the list shows for a conversation whose agent is still working. */
  const workingLabel = (conversation: Conversation): { text: string; waiting: boolean } | undefined => {
    if (!conversation.busy) return undefined
    if (conversation.confirmation) return { text: t('status.awaitingConfirm'), waiting: true }
    if (conversation.status === AWAITING_PREVIEW_STATUS) return { text: t('status.awaiting_preview'), waiting: true }
    return { text: statusText(conversation.status), waiting: false }
  }

  // The conversation of a Gift not created yet has no drawer entry of its own; it shows there once
  // started, so an agent left working in it can be found again. "+" starts another one.
  const newGiftWork = conversations.peek(NEW_GIFT_KEY)
  const newGiftStarted = !!newGiftWork && (newGiftWork.busy || newGiftWork.messages.length > 0)
  const newGiftWorking = newGiftWork && workingLabel(newGiftWork)
  const isHome = !!active?.isGeneral
  const runnable = (gift: Gift) => !!(gift.releaseSnapshotId || gift.hasDraft)
  /** Newest first by the date that counts: a release by when it was published, a Gift in development by when it was created. */
  const byDate = (a: Gift, b: Gift) => (b.publishedAt ?? b.createdAt ?? 0) - (a.publishedAt ?? a.createdAt ?? 0)
  const needle = drawerQuery.trim().toLocaleLowerCase(locale)
  const drawerGifts = gifts.filter((gift) => !needle || gift.name.toLocaleLowerCase(locale).includes(needle)).sort(byDate)
  // What the text being typed on the home chat would open: own Gifts by name, then Square works
  // not installed yet. Matched here, without the model; the message goes out only when nothing fits.
  const typed = isHome && input.trim().length <= 12 ? input.trim().toLocaleLowerCase(locale) : ''
  const quickMatches = typed ? [
    ...gifts.filter((gift) => runnable(gift) && gift.name.toLocaleLowerCase(locale).includes(typed)).sort(byDate)
      .map((gift) => ({ key: gift.id, ...appearanceOf(gift), name: gift.name, hint: t('match.open'), run: () => void runGift(gift) })),
    ...squareWorks.filter((work) => !gifts.some((gift) => gift.squareId === work.id) && t(`square.${work.id}.name`).toLocaleLowerCase(locale).includes(typed))
      .map((work) => ({ key: work.id, Icon: work.icon, tone: work.tone, name: t(`square.${work.id}.name`), hint: t('match.square'), run: () => void runWork(work) })),
  ].slice(0, 4) : []
  // Quick access lists the works the user kept and, apart from those, the ones opened so far in the
  // order of their first open. A Square work installed as a Gift opens as that Gift.
  const quickEntry = (id: string): QuickEntry | undefined => {
    const gift = gifts.find((candidate) => candidate.id === id)
    if (gift) return runnable(gift) ? { key: id, ...appearanceOf(gift), name: gift.name, run: () => void runGift(gift) } : undefined
    const work = squareWorks.find((candidate) => squareGiftId(candidate.id) === id)
    if (!work || gifts.some((candidate) => candidate.squareId === work.id)) return undefined
    return { key: id, Icon: work.icon, tone: work.tone, name: t(`square.${work.id}.name`), run: () => void runWork(work) }
  }
  const keptEntries = pinned.map(quickEntry).filter((entry): entry is QuickEntry => entry !== undefined)
  const recentEntries = Object.keys(opened).filter((id) => !pinned.includes(id)).sort((a, b) => opened[b] - opened[a])
    .map(quickEntry).filter((entry): entry is QuickEntry => entry !== undefined).slice(0, 8)

  const startPrompt = (prompt: string) => {
    newGift()
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  const startGeneralPrompt = (prompt: string) => {
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  const requestSharedStorage = async () => {
    try {
      await giftStore.requestStorageAccess()
      await checkStorage()
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error))
    }
  }

  // Storage state unknown on cold start or the saved session not applied yet: show a quiet splash
  // instead of flashing a default screen or the authorize gate for the bridge round-trips.
  if (!restored && !storageError && storageStatus?.granted !== false) return <div className="app-shell">
    <main className="screen storage-screen"><div className="boot-stack">
      <CraftMark size="large" />
      <div className="boot-dots"><i /><i /><i /></div>
    </div></main>
  </div>

  if (!storageStatus?.granted) return <div className="app-shell">
    <main className="screen storage-screen">
      <CraftMark size="large" />
      <h1>{t('storage.title')}</h1>
      <p>{t('storage.body')}</p>
      {storageStatus?.path && <code>{storageStatus.path}</code>}
      {storageError && <p className="storage-error" role="alert">{storageError}</p>}
      <button className="primary-button" onClick={() => void requestSharedStorage()}>{t('storage.authorize')}<ChevronRight size={18} /></button>
      <small>{t('storage.hint')}</small>
    </main>
  </div>

  return <div className="app-shell">
    {!settingsOpen && !squareOpen && active && <main className="screen craft-screen">
      <PageHeader
        title={activeGift?.name ?? (active.isNew ? t('workspace.newGift') : 'Craft')}
        subtitle={activeGift ? giftStatus(activeGift) : active.isNew ? t('workspace.newGiftHint') : t('workspace.generalHint')}
        leading={<button className="page-back" aria-label={t('drawer.title')} aria-expanded={drawerOpen} onClick={openDrawer}><Menu size={24} /></button>}
        trailing={activeGift && <>
          {runnable(activeGift) && <button className="workspace-more" aria-label={t('work.open')} onClick={() => void runGift(activeGift)}><Play size={21} /></button>}
          <button className="workspace-more" aria-label={t('menu.more')} aria-expanded={toolsOpen} onClick={() => setToolsOpen(true)}><MoreHorizontal size={23} /></button>
        </>} />

      <section className="conversation-wrap">
        <div ref={conversationRef} className={`conversation ${isWelcome ? 'welcome-conversation' : ''}`} onScroll={onConversationScroll}>
          {isWelcome ? <div className="welcome">
            <CraftMark size="large" />
            <h1>{t(active.isNew ? 'welcome.title' : 'welcome.generalTitle')}</h1>
            <p>{t(active.isNew ? 'welcome.subtitle' : 'welcome.generalSubtitle')}</p>
            {active.isGeneral && <button className="welcome-new" onClick={newGift}>
              <span className="suggestion-icon"><Sparkles size={19} /></span><span><strong>{t('welcome.newGift')}</strong><small>{t('welcome.newGiftSubtitle')}</small></span><ChevronRight size={17} />
            </button>}
            <p className="suggestion-label">{t(active.isNew ? 'welcome.suggestions' : 'welcome.generalSuggestions')}</p>
            <div className="suggestion-list">
              {suggestions.map(({ key, icon: Icon, prompt }) => <button className="suggestion" key={key} onClick={() => (active.isNew ? startPrompt : startGeneralPrompt)(t(prompt))}>
                <span className="suggestion-icon"><Icon size={19} /></span><span><strong>{t(`${key}.title`)}</strong><small>{t(`${key}.subtitle`)}</small></span><ChevronRight size={17} />
              </button>)}
            </div>
          </div> : <div className="message-list">
            {active.messages.map((message) => {
              if (message.role === 'work') {
                const gift = gifts.find((candidate) => candidate.id === message.giftId)
                // A deleted Gift leaves no card behind.
                if (!gift) return null
                const { Icon, tone } = appearanceOf(gift)
                return <WorkCard key={message.id} icon={Icon} tone={tone} name={gift.name} status={giftStatus(gift)} onOpen={() => void runGift(gift)} onChat={gift.hasWorkspace ? () => openGift(gift) : undefined} openLabel={t('work.open')} chatLabel={t('work.chat')} />
              }
              return <article className={`message ${message.role}`} key={message.id}>
                {message.role === 'assistant' && <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong>
                  <button className={`speak-button ${speakingId === message.id ? 'active' : ''}`} aria-label={t(speakingId === message.id ? 'tts.stop' : 'tts.read')}
                    onClick={() => void toggleSpeech(message.id, message.text)}>
                    {speechBusyId === message.id ? <LoaderCircle className="spin" size={14} /> : speakingId === message.id ? <Square size={13} /> : <Volume2 size={15} />}
                  </button></div>}
                {message.role === 'user'
                  ? <div className="message-content">{message.image && <img className="message-image" src={message.image} alt={t('composer.attachment')} />}{message.text}</div>
                  : <Markdown text={message.text} />}
              </article>
            })}
            {active.gift?.squareId && active.messages.length === 0 && !busy && <article className="message assistant">
              <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong></div>
              <Markdown text={t('welcome.remixSubtitle', { name: active.gift.name })} />
            </article>}
            {active.liveText && <article className="message assistant">
              <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong></div>
              <Markdown text={active.liveText} />
            </article>}
            {active.status && <div className="working"><LoaderCircle className="spin" size={17} /><span>{statusText(active.status)}</span></div>}
            {active.confirmation && <div className="confirmation">
              <span className="confirmation-icon"><Rocket size={20} /></span>
              <div><strong>{active.confirmation.action}</strong><p>{t('confirm.body')}</p></div>
              <div className="confirmation-actions">
                <button onClick={() => active.resolveConfirmation(false)}>{t('confirm.cancel')}</button>
                <button className="primary-button" onClick={() => active.resolveConfirmation(true)}><Check size={16} />{t('confirm.ok')}</button>
              </div>
            </div>}
          </div>}
        </div>
        {!isWelcome && !atBottom && <button className="jump-latest" onClick={scrollToLatest}>{t('chat.latest')}</button>}
      </section>

      <div className="composer-area">
        {quickMatches.length > 0 && <div className="match-list" aria-label={t('match.title')}>
          {quickMatches.map(({ key, Icon, tone, name, hint, run }) => <button className="match" key={key} onClick={() => { setInput(''); run() }}>
            <span className={`match-icon tone-${tone}`}><Icon size={18} /></span>
            <span><strong>{name}</strong><small>{hint}</small></span>
            <Play size={14} fill="currentColor" />
          </button>)}
        </div>}
        {quickOpen && (keptEntries.length > 0 || recentEntries.length > 0) && <>
          <button className="quick-dismiss" aria-label={t('menu.close')} onClick={() => setQuickOpen(false)} />
          <section className="quick-panel" role="dialog" aria-label={t('quick.title')}>
            {keptEntries.length > 0 && <div className="quick-group"><p className="quick-group-title">{t('quick.title')}</p><QuickGrid entries={keptEntries} onPick={() => setQuickOpen(false)} /></div>}
            {recentEntries.length > 0 && <div className="quick-group"><p className="quick-group-title">{t('quick.recent')}</p><QuickGrid entries={recentEntries} onPick={() => setQuickOpen(false)} /></div>}
          </section>
        </>}
        {pendingImage && <div className="attachment">
          <img src={pendingImage} alt={t('composer.attachment')} />
          <button aria-label={t('composer.removeAttachment')} onClick={() => setPendingImage(undefined)}><X size={14} /></button>
        </div>}
        <form className="composer" onSubmit={send}>
          <button type="button" className={`quick-toggle ${quickOpen ? 'active' : ''}`} aria-label={t('quick.title')} aria-expanded={quickOpen}
            onPointerDown={(event) => event.preventDefault()} onClick={() => setQuickOpen(!quickOpen)}><LayoutGrid size={20} /></button>
          <button type="button" className="attach-button" aria-label={t('composer.attach')}
            onPointerDown={(event) => event.preventDefault()} onClick={() => imageInputRef.current?.click()}><ImagePlus size={20} /></button>
          <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden
            onChange={(event) => { pickImage(event.target.files?.[0] ?? undefined); event.target.value = '' }} />
          <textarea ref={composerRef} aria-label={composerPlaceholder} value={input} rows={1}
            onChange={(event) => { setInput(event.target.value); setQuickOpen(false) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
            placeholder={composerPlaceholder} />
          {busy
            ? <button className="send-button stop" aria-label={t('chat.stop')} type="button" onClick={stopAgent}><Square size={17} /></button>
            : <button className="send-button" aria-label={t('composer.send')} disabled={!input.trim() && !pendingImage} type="submit"><ArrowUp size={20} /></button>}
        </form>
      </div>
    </main>}

    {squareOpen && <SquarePage
      busy={squareBusy}
      onBack={() => setSquareOpen(false)}
      onRun={(work) => void runWork(work)}
      onDevelop={(work) => void developWork(work)}
      isInstalled={(work) => gifts.some((gift) => gift.squareId === work.id)}
      t={t} />}

    {drawerOpen && <Drawer
      homeActive={isHome}
      query={drawerQuery}
      rows={drawerGifts.map((gift) => {
        const { Icon, tone } = appearanceOf(gift)
        const live = conversations.peek(gift.id)
        return { id: gift.id, icon: Icon, tone, name: gift.name, status: giftStatus(gift), working: live && workingLabel(live) }
      })}
      newGiftRow={newGiftStarted ? { status: t('workspace.newGiftHint'), working: newGiftWorking } : undefined}
      onQuery={setDrawerQuery}
      onOpenGift={(id) => {
        const gift = gifts.find((candidate) => candidate.id === id)
        if (!gift) return
        if (runnable(gift)) void runGift(gift)
        else openGift(gift)
      }}
      onManageGift={(id) => {
        const gift = gifts.find((candidate) => candidate.id === id)
        if (!gift) return
        setManageTarget(gift)
        setConfirmAction(undefined)
      }}
      onNewGift={newGift}
      onOpenNewGift={() => { if (newGiftWork) void showConversation(newGiftWork).catch(showError) }}
      onOpenGeneral={openGeneral}
      onOpenSquare={() => { setDrawerOpen(false); setSquareOpen(true) }}
      onOpenSettings={() => { setDrawerOpen(false); setSettingsOpen(true) }}
      onClose={() => setDrawerOpen(false)}
      modelLabel={config.model || t('profile.modelHint')}
      emptyLabel={t(needle ? 'drawer.noResults' : 'drawer.empty')}
      t={t} />}

    {toolsOpen && <>
      <button className="tools-dismiss" aria-label={t('menu.close')} onClick={() => setToolsOpen(false)} />
      <section className="tools-menu" role="menu" aria-label={t('menu.more')}>
        {conversationOpen && activeGift && <>
          <button role="menuitem" onClick={() => { setToolsOpen(false); setVersionsOpen(true) }}><FolderGit2 size={18} /><span>{t('menu.versions')}</span><ChevronRight size={15} /></button>
          {activeGift.releaseSnapshotId && <button role="menuitem" onClick={() => { setToolsOpen(false); void runGift(activeGift, 'release') }}><Play size={18} /><span>{t('menu.openRelease')}</span><ChevronRight size={15} /></button>}
          {activeGift.hasDraft && <button role="menuitem" onClick={() => { setToolsOpen(false); void runGift(activeGift, 'draft') }}><Play size={18} /><span>{t('menu.openDraft')}</span><ChevronRight size={15} /></button>}
          <button role="menuitem" onClick={() => { setToolsOpen(false); setManageTarget(activeGift); setConfirmAction(undefined) }}><Trash2 size={18} /><span>{t('gift.manage')}</span><ChevronRight size={15} /></button>
        </>}
      </section>
    </>}

    {settingsOpen && <SettingsPage
      config={config}
      onConfig={setConfig}
      onSave={(event) => void saveSettings(event)}
      onBack={() => setSettingsOpen(false)}
      t={t} />}

    {versionsOpen && activeGift && <VersionsSheet
      gift={activeGift}
      versions={versions}
      rollingBack={rollingBack}
      locale={locale}
      onRollback={(snapshot) => void rollback(snapshot)}
      onClose={() => setVersionsOpen(false)}
      t={t} />}

    {manageTarget && <ManageSheet
      gift={manageTarget}
      confirmAction={confirmAction}
      busy={deleting}
      onAction={(action) => void manageGift(manageTarget, action)}
      onClose={() => { setManageTarget(undefined); setConfirmAction(undefined) }}
      t={t} />}

    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>
}
