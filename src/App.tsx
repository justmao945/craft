import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowUp, BarChart3, Blocks, BookOpen, CalendarCheck2, Check, ChevronRight, CircleUserRound,
  Clock3, Compass, FolderGit2, LayoutGrid, Lightbulb, LoaderCircle, MessageCircle,
  MoreHorizontal, NotebookPen, Pin, Play, Plus, Rocket, Search, ShieldCheck, Sparkles, Square, Trash2, X,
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
import { detectLanguage, followSystemLanguage, isMessageKey, localeOf, translate } from './i18n'
import type { Language, MessageKey } from './i18n'
import { generalStore, giftStore, runtime } from './native/craft'
import { squareGiftId, squareWorks } from './square/catalog'
import type { SquareWork } from './square/catalog'
import type { AgentConfig, ChatMessage, Gift, SessionState, Snapshot, StorageStatus } from './types'
import './styles.css'

type Tab = 'craft' | 'gifts' | 'discover' | 'profile'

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

function CraftMark({ size = 'normal' }: { size?: 'small' | 'normal' | 'large' }) {
  return <span className={`craft-mark ${size}`}><Blocks strokeWidth={2.2} /></span>
}

/** Single line of a message with its Markdown markup removed, for the conversation lists. */
function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(#{1,6}|[-*+]|\d+\.)\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`|\*)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function conversationPreview(messages: ChatMessage[] | undefined, fallback: string): string {
  const latest = messages?.at(-1)
  return latest && latest.id !== 'welcome' ? plainText(latest.text) : fallback
}

/** State of a conversation whose agent is still working; `waiting` when only the user can move it on. */
function Working({ text, waiting }: { text: string; waiting: boolean }) {
  return <span className="row-working">{waiting ? <i /> : <LoaderCircle className="spin" size={12} />}{text}</span>
}

export default function App() {
  const [gifts, setGifts] = useState<Gift[]>([])
  const [activeTab, setActiveTab] = useState<Tab>('craft')
  const [notice, setNotice] = useState('')
  const [today] = useState(() => new Date().toDateString())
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
  const [storedPreviews, setStoredPreviews] = useState<Record<string, ChatMessage[]>>({})
  const [giftQuery, setGiftQuery] = useState('')
  const [toolsOpen, setToolsOpen] = useState(false)
  const [versions, setVersions] = useState<Snapshot[]>([])
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [deleteCandidate, setDeleteCandidate] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const [rollingBack, setRollingBack] = useState(false)
  const [squareSelected, setSquareSelected] = useState<SquareWork['id']>()
  const [squareBusy, setSquareBusy] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const conversationRef = useRef<HTMLDivElement>(null)
  const pinnedToBottom = useRef(true)
  const installLock = useRef(false)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  // The UI session, written outside render only: tab, open conversation and unsent drafts.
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
  // Agents report to the app through the store; the report targets are wired once mounted.
  useEffect(() => {
    conversations.connect({ giftsChanged: refreshGifts, bound: adoptDraft })
  }, [conversations, refreshGifts])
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
      sessionRef.current = { activeTab: saved.activeTab, conversation: saved.conversation, drafts }
      sessionReady.current = true
      setGifts(initialGifts)
      setConfig(initialConfig)
      if (saved.activeTab) setActiveTab(saved.activeTab)
      // A cold start reopens the conversation that was on screen.
      const gift = initialGifts.find((candidate) => candidate.id === saved.conversation)
      const reopened = saved.conversation === GENERAL_KEY ? conversations.general() : gift && conversations.forGift(gift)
      if (reopened) {
        setActive(reopened)
        setInput(drafts[reopened.key] ?? '')
        void reopened.load().catch(showError)
      }
      setRestored(true)
    })().catch((error) => {
      // The app continues from its defaults; the toast carries what went wrong.
      showError(error)
      setRestored(true)
    })
    return () => { alive = false }
  }, [conversations, showError, storageStatus?.granted])

  useEffect(() => {
    sessionRef.current.activeTab = activeTab
    sessionRef.current.conversation = active?.gift?.id ?? (active?.isGeneral ? GENERAL_KEY : undefined)
    persistSession()
    // The bound Gift id is a dependency of its own: create_gift changes the conversation's
    // key without replacing the conversation object, and the new key is what a cold start opens.
  }, [activeTab, active, active?.gift?.id, persistSession])

  useEffect(() => {
    if (!active) return
    sessionRef.current.drafts[active.key] = input
    const timeout = setTimeout(persistSession, 400)
    return () => clearTimeout(timeout)
  }, [input, active, active?.key, persistSession])

  useEffect(() => {
    if (!deleteCandidate) return
    const timeout = setTimeout(() => setDeleteCandidate(undefined), 3000)
    return () => clearTimeout(timeout)
  }, [deleteCandidate])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!toolsOpen && !versionsOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setToolsOpen(false)
      setVersionsOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [toolsOpen, versionsOpen])

  useEffect(() => {
    const composer = composerRef.current
    if (!composer) return
    composer.style.height = 'auto'
    composer.style.height = `${Math.min(composer.scrollHeight, 112)}px`
  }, [input, activeTab, active])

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
  useLayoutEffect(() => {
    if (!active || !pinnedToBottom.current) return
    const element = conversationRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [active, active?.messages, active?.status])
  // The keyboard and the growing composer shrink the history: a reader at its bottom stays there.
  useEffect(() => {
    const element = conversationRef.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (pinnedToBottom.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [active])
  // Only the conversation on screen may have a preview open over it; see conversations.ts.
  const conversationOpen = activeTab === 'craft' && !!active && !settingsOpen
  useEffect(() => {
    if (!active) return
    active.setVisible(conversationOpen)
    return () => active.setVisible(false)
  }, [active, conversationOpen])

  useEffect(() => {
    if (activeGift && versionsOpen) void giftStore.listSnapshots(activeGift.id).then(setVersions).catch(showError)
  }, [activeGift, versionsOpen, showError])

  // The list shows each conversation's last message; ones not opened yet are read from storage.
  useEffect(() => {
    if (activeTab !== 'craft' || active) return
    let alive = true
    // A gift can vanish under this read: deleting it lands before the registry refresh.
    // An unreadable history only means the row falls back to its status text.
    void Promise.all([
      generalStore.getConversation().catch((): ChatMessage[] => []),
      ...gifts.map((gift) => giftStore.getConversation(gift.id).catch((): ChatMessage[] => [])),
    ]).then((histories) => {
      if (alive) setStoredPreviews(Object.fromEntries([GENERAL_KEY, ...gifts.map((gift) => gift.id)].map((key, index) => [key, histories[index]])))
    }).catch(showError)
    return () => { alive = false }
  }, [activeTab, active, gifts, showError])

  // System back gesture: the overlay or page on top closes first, down to the tab screens.
  const closeConversation = useCallback(() => {
    setActive(undefined)
    setToolsOpen(false)
  }, [])
  useBackGesture(conversationOpen, closeConversation)
  useBackGesture(settingsOpen, () => setSettingsOpen(false))
  useBackGesture(toolsOpen, () => setToolsOpen(false))
  useBackGesture(versionsOpen, () => setVersionsOpen(false))
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))

  const showConversation = useCallback(async (conversation: Conversation) => {
    setActive(conversation)
    setInput(sessionRef.current.drafts[conversation.key] ?? '')
    setToolsOpen(false)
    setActiveTab('craft')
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
    void showConversation(conversations.general()).catch(showError)
  }, [conversations, showError, showConversation])

  const send = (event: FormEvent) => {
    event.preventDefault()
    const prompt = input.trim()
    if (!prompt || !active || active.busy) return
    setInput('')
    pinToBottom()
    void active.send(prompt)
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

  const deleteGift = async (gift: Gift) => {
    if (deleting) return
    if (conversations.peek(gift.id)?.busy) {
      setNotice(t('notice.stopFirst'))
      return
    }
    if (deleteCandidate !== gift.id) {
      setDeleteCandidate(gift.id)
      return
    }
    setDeleting(true)
    try {
      await runtime.closePreview()
      await giftStore.deleteGift(gift.id)
      conversations.remove(gift.id)
      delete sessionRef.current.drafts[gift.id]
      if (active?.gift?.id === gift.id) setActive(undefined)
      setDeleteCandidate(undefined)
      setToolsOpen(false)
      await refreshGifts()
      setNotice(t('notice.deleted', { name: gift.name }))
    } catch (error) {
      showError(error)
    } finally {
      setDeleting(false)
    }
  }

  /** Gifts tab: a tap runs the newest build there is, the published one when both exist. */
  const runGift = (gift: Gift) => {
    if (gift.releaseSnapshotId) return runtime.openRelease(gift.id, gift.name).catch(showError)
    if (gift.hasDraft) return runtime.openDraft(gift.id, gift.name).catch(showError)
    return Promise.resolve()
  }

  /** Runs a Square work as it is: nothing is added to the Gifts or to the conversations. */
  const runWork = async (work: SquareWork) => {
    if (squareBusy) return
    setSquareBusy(true)
    try {
      const bundle = await work.load()
      await runtime.openWork(squareGiftId(work.id), t(`square.${work.id}.name`), bundle)
    } catch (error) {
      showError(error)
    } finally {
      setSquareBusy(false)
    }
  }

  /** Opens the work's sources in a conversation, installing the work as a Gift the first time. */
  const developWork = async (work: SquareWork) => {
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
      }
      await showConversation(conversations.forGift(gift))
    } catch (error) {
      showError(error)
    } finally {
      installLock.current = false
      setSquareBusy(false)
    }
  }

  const busy = active?.busy ?? false
  const isWelcome = !!active && !active.gift && active.messages.length === 0 && !active.status
  const suggestions = active?.isNew ? giftSuggestions : generalSuggestions
  const composerPlaceholder = activeGift
    ? t('composer.giftPlaceholder')
    : active?.isNew ? t('composer.placeholder') : t('composer.generalPlaceholder')
  const giftStatus = (gift: Gift) => t(gift.hasDraft ? 'gift.draft' : gift.releaseSnapshotId ? 'gift.published' : 'gift.developing')
  const selectedWork = squareWorks.find((work) => work.id === squareSelected)
  const runnableGifts = gifts.filter((gift) => gift.releaseSnapshotId || gift.hasDraft)
  const normalizedGiftQuery = giftQuery.trim().toLocaleLowerCase(locale)
  const filteredGifts = normalizedGiftQuery
    ? runnableGifts.filter((gift) => gift.name.toLocaleLowerCase(locale).includes(normalizedGiftQuery))
    : runnableGifts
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

  const general = conversations.peek(GENERAL_KEY)
  // The conversation of a Gift not created yet is not a list entry of its own; it shows here once
  // started, so an agent left working there can be found again. "+" starts another one.
  const newGiftWork = conversations.peek(NEW_GIFT_KEY)
  const newGiftWorking = newGiftWork && workingLabel(newGiftWork)
  const newGiftTime = newGiftWork?.messages.at(-1)?.createdAt
  const generalMessages = general?.messages ?? storedPreviews[GENERAL_KEY]
  const generalWorking = general && workingLabel(general)
  const generalPreview = conversationPreview(generalMessages, t('workspace.generalHint'))
  const generalLastMessage = generalMessages?.at(-1)
  const generalUpdatedAt = generalLastMessage && generalLastMessage.id !== 'welcome' ? generalLastMessage.createdAt : undefined
  const formatListTime = (timestamp: number) => {
    const date = new Date(timestamp)
    return new Intl.DateTimeFormat(locale, date.toDateString() === today
      ? { hour: '2-digit', minute: '2-digit' }
      : { month: 'short', day: 'numeric' }).format(date)
  }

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
    {!settingsOpen && activeTab === 'craft' && !active && <main className="screen tab-screen craft-list-screen">
      <header className="section-header">
        <div><h1>{t('nav.craft')}</h1><p>{t('craft.conversationsHint')}</p></div>
        <button className="workspace-more" aria-label={t('workspace.newGiftAction')} onClick={newGift}><Plus size={23} /></button>
      </header>
      <section className="conversation-list" aria-label={t('craft.conversations')}>
        <button className="conversation-row pinned" onClick={openGeneral}>
          <span className="conversation-avatar general"><MessageCircle size={23} /></span>
          <span className="conversation-row-main">
            <span className="conversation-row-title"><strong>{t('workspace.general')}<Pin size={12} /></strong>{generalWorking ? <Working {...generalWorking} /> : generalUpdatedAt && <time>{formatListTime(generalUpdatedAt)}</time>}</span>
            <small>{generalPreview}</small>
          </span>
        </button>
        {newGiftWork && (newGiftWork.busy || newGiftWork.messages.length > 0) && <button className="conversation-row" onClick={() => void showConversation(newGiftWork).catch(showError)}>
          <span className="conversation-avatar tone-mint"><Sparkles size={23} /></span>
          <span className="conversation-row-main">
            <span className="conversation-row-title"><strong>{t('workspace.newGift')}</strong>{newGiftWorking ? <Working {...newGiftWorking} /> : newGiftTime && <time>{formatListTime(newGiftTime)}</time>}</span>
            <small>{conversationPreview(newGiftWork.messages, t('workspace.newGiftHint'))}</small>
          </span>
        </button>}
        {gifts.map((gift) => {
          const { Icon, tone } = appearanceOf(gift)
          const live = conversations.peek(gift.id)
          const working = live && workingLabel(live)
          return <button className="conversation-row" key={gift.id} onClick={() => openGift(gift)}>
            <span className={`conversation-avatar tone-${tone}`}><Icon size={23} /></span>
            <span className="conversation-row-main">
              <span className="conversation-row-title"><strong>{gift.name}</strong>{working ? <Working {...working} /> : <time>{formatListTime(gift.updatedAt)}</time>}</span>
              <small>{conversationPreview(live?.messages ?? storedPreviews[gift.id], giftStatus(gift))}</small>
            </span>
          </button>
        })}
      </section>
    </main>}

    {!settingsOpen && activeTab === 'craft' && active && <main className="screen craft-screen">
      <PageHeader
        title={activeGift?.name ?? (active.isNew ? t('workspace.newGift') : t('workspace.general'))}
        subtitle={activeGift ? giftStatus(activeGift) : active.isNew ? t('workspace.newGiftHint') : t('workspace.generalHint')}
        backLabel={t('craft.back')} onBack={closeConversation}
        trailing={activeGift ? <button className="workspace-more" aria-label={t('menu.more')} aria-expanded={toolsOpen} onClick={() => setToolsOpen(true)}>
          <MoreHorizontal size={23} />
        </button> : undefined} />

      <section className="conversation-wrap">
        <div ref={conversationRef} className={`conversation ${isWelcome ? 'welcome-conversation' : ''}`} onScroll={onConversationScroll}>
          {isWelcome ? <div className="welcome">
            <CraftMark size="large" />
            <h1>{t(active.isNew ? 'welcome.title' : 'welcome.generalTitle')}</h1>
            <p>{t(active.isNew ? 'welcome.subtitle' : 'welcome.generalSubtitle')}</p>
            <p className="suggestion-label">{t(active.isNew ? 'welcome.suggestions' : 'welcome.generalSuggestions')}</p>
            <div className="suggestion-list">
              {suggestions.map(({ key, icon: Icon, prompt }) => <button className="suggestion" key={key} onClick={() => (active.isNew ? startPrompt : startGeneralPrompt)(t(prompt))}>
                <span className="suggestion-icon"><Icon size={19} /></span><span><strong>{t(`${key}.title`)}</strong><small>{t(`${key}.subtitle`)}</small></span><ChevronRight size={17} />
              </button>)}
            </div>
          </div> : <div className="message-list">
            {active.messages.map((message) => <article className={`message ${message.role}`} key={message.id}>
              {message.role === 'assistant' && <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong></div>}
              {message.role === 'user' ? <div className="message-content">{message.text}</div> : <Markdown text={message.text} />}
            </article>)}
            {active.gift?.squareId && active.messages.length === 0 && !busy && <article className="message assistant">
              <div className="assistant-label"><CraftMark size="small" /><strong>Craft</strong></div>
              <Markdown text={t('welcome.remixSubtitle', { name: active.gift.name })} />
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
        <form className="composer" onSubmit={send}>
          <textarea ref={composerRef} aria-label={composerPlaceholder} value={input} rows={1}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
            placeholder={composerPlaceholder} />
          {busy
            ? <button className="send-button stop" aria-label={t('chat.stop')} type="button" onClick={stopAgent}><Square size={17} /></button>
            : <button className="send-button" aria-label={t('composer.send')} disabled={!input.trim()} type="submit"><ArrowUp size={20} /></button>}
        </form>
      </div>
    </main>}

    {!settingsOpen && activeTab === 'discover' && <main className="screen tab-screen discover-screen">
      <header className="section-header"><div><h1>{t('discover.title')}</h1><p>{t('discover.subtitle')}</p></div></header>
      <section className="square-grid" role="listbox" aria-label={t('nav.discover')}>
        {squareWorks.map((work) => {
          const Icon = work.icon
          const selected = squareSelected === work.id
          return <button key={work.id} className={`square-tile ${selected ? 'selected' : ''}`} role="option" aria-selected={selected} onClick={() => setSquareSelected(work.id)}>
            <span className={`template-icon tone-${work.tone}`}><Icon size={27} /></span>
            <strong>{t(`square.${work.id}.name`)}</strong>
          </button>
        })}
      </section>
      <div className="square-dock">
        {selectedWork
          ? <span className="square-dock-copy"><strong>{t(`square.${selectedWork.id}.name`)}</strong><small>{t(`square.${selectedWork.id}.description`)}</small></span>
          : <span className="square-dock-copy idle">{t('square.pick')}</span>}
        <button className="square-develop" disabled={!selectedWork || squareBusy} onClick={() => { if (selectedWork) void developWork(selectedWork) }}>{t('square.develop')}</button>
        <button className="square-run" disabled={!selectedWork || squareBusy} onClick={() => { if (selectedWork) void runWork(selectedWork) }}>
          {squareBusy ? <LoaderCircle className="spin" size={17} /> : <Play size={15} fill="currentColor" />}{t('square.run')}
        </button>
      </div>
    </main>}

    {!settingsOpen && activeTab === 'gifts' && <main className="screen tab-screen gifts-screen">
      <header className="section-header"><div><h1>{t('gifts.title')}</h1><p>{t('gifts.subtitle')}</p></div></header>
      {runnableGifts.length === 0 ? <div className="empty-gifts">
        <span><Lightbulb size={29} /></span><h2>{t('empty.title')}</h2><p>{t(gifts.length ? 'empty.pendingBody' : 'empty.body')}</p>
        <button className="primary-button" onClick={() => (gifts.length ? setActiveTab('craft') : newGift())}>{t(gifts.length ? 'empty.goCraft' : 'empty.cta')}<ChevronRight size={18} /></button>
      </div> : <>
        <label className="gift-search"><Search size={18} /><input type="search" aria-label={t('gifts.search')} placeholder={t('gifts.search')} value={giftQuery} onChange={(event) => setGiftQuery(event.target.value)} /></label>
        {filteredGifts.length === 0 ? <div className="gift-search-empty"><Search size={24} /><p>{t('gifts.noResults')}</p></div> : <section className="gift-list" aria-label={t('gifts.aria')}>
          {filteredGifts.map((gift) => {
            const { Icon, tone } = appearanceOf(gift)
            const confirming = deleteCandidate === gift.id
            return <div className={`gift-row ${confirming ? 'confirming' : ''}`} key={gift.id}
              onContextMenu={(event) => { event.preventDefault(); setDeleteCandidate(confirming ? undefined : gift.id) }}>
              <button className="gift-main" onClick={() => (confirming ? void deleteGift(gift) : void runGift(gift))}>
                <span className={`gift-icon tone-${tone}`}><Icon size={22} /></span>
                <span className="gift-info">
                  <span className="gift-title"><strong>{confirming ? t('gift.deleteTapHint', { name: gift.name }) : gift.name}</strong></span>
                  <small><i className={gift.releaseSnapshotId && !gift.hasDraft ? 'published' : ''} />{giftStatus(gift)} · {new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(gift.updatedAt)}</small>
                </span>
              </button>
              {confirming
                ? <span className="gift-remove"><Trash2 size={18} /></span>
                : <><button className="gift-chat" onClick={() => openGift(gift)}>{t('gifts.chat')}</button><span className="gift-run"><Play size={13} fill="currentColor" /></span></>}
            </div>
          })}
        </section>}
      </>}
    </main>}

    {!settingsOpen && activeTab === 'profile' && <main className="screen tab-screen profile-screen">
      <header className="section-header"><div><h1>{t('nav.profile')}</h1></div></header>
      <p className="menu-label profile-menu-label">{t('profile.settings')}</p>
      <section className="settings-list">
        <button onClick={() => setSettingsOpen(true)}><span className="settings-icon"><Sparkles size={19} /></span><span><strong>{t('profile.model')}</strong><small>{config.model || t('profile.modelHint')}</small></span><ChevronRight size={18} /></button>
      </section>
      <p className="menu-label">{t('profile.about')}</p>
      <section className="settings-list static-list">
        <div><span className="settings-icon"><ShieldCheck size={19} /></span><span><strong>{t('profile.dataLocal')}</strong><small>{t('profile.dataLocalHint')}</small></span></div>
        <div><span className="settings-icon"><Blocks size={19} /></span><span><strong>Craft</strong><small>{t('profile.version')}</small></span></div>
      </section>
    </main>}

    {!settingsOpen && !conversationOpen && <nav className="bottom-nav" aria-label={t('nav.craft')}>
      {([
        { id: 'craft', label: t('nav.craft'), icon: Sparkles },
        { id: 'gifts', label: t('nav.gifts'), icon: LayoutGrid },
        { id: 'discover', label: t('nav.discover'), icon: Compass },
        { id: 'profile', label: t('nav.profile'), icon: CircleUserRound },
      ] as { id: Tab; label: string; icon: LucideIcon }[]).map(({ id, label, icon: Icon }) => <button key={id} className={activeTab === id ? 'active' : ''} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}>
        <span><Icon size={22} strokeWidth={1.9} /></span><small>{label}</small>
      </button>)}
    </nav>}

    {toolsOpen && <>
      <button className="tools-dismiss" aria-label={t('menu.close')} onClick={() => setToolsOpen(false)} />
      <section className="tools-menu" role="menu" aria-label={t('menu.more')}>
        {conversationOpen && activeGift && <>
          <button role="menuitem" onClick={() => { setToolsOpen(false); setVersionsOpen(true) }}><FolderGit2 size={18} /><span>{t('menu.versions')}</span><ChevronRight size={15} /></button>
          {activeGift.releaseSnapshotId && <button role="menuitem" onClick={() => { setToolsOpen(false); void runtime.openRelease(activeGift.id, activeGift.name).catch(showError) }}><Play size={18} /><span>{t('menu.openRelease')}</span><ChevronRight size={15} /></button>}
          {activeGift.hasDraft && <button role="menuitem" onClick={() => { setToolsOpen(false); void runtime.openDraft(activeGift.id, activeGift.name).catch(showError) }}><Play size={18} /><span>{t('menu.openDraft')}</span><ChevronRight size={15} /></button>}
          <button className={`danger-menu-item ${deleteCandidate === activeGift.id ? 'confirming' : ''}`} role="menuitem" disabled={busy} onClick={() => void deleteGift(activeGift)}><Trash2 size={18} /><span>{deleteCandidate === activeGift.id ? t('gift.deleteConfirm') : t('gift.delete', { name: activeGift.name })}</span></button>
        </>}
      </section>
    </>}

    {settingsOpen && <main className="screen settings-page">
      <PageHeader title={t('settings.title')} backLabel={t('settings.back')} onBack={() => setSettingsOpen(false)} />
      <div className="settings-page-content">
        <form className="settings-form" onSubmit={(event) => void saveSettings(event)}>
          <section className="settings-group" aria-label={t('settings.service')}>
            <p className="settings-group-title">{t('settings.service')}</p>
            <div className="settings-fields">
              <label>API Key<div className="field"><input type="password" autoComplete="off" placeholder="sk-…" value={config.apiKey} onChange={(event) => setConfig({ ...config, apiKey: event.target.value })} /></div></label>
              <label>{t('settings.baseUrl')}<div className="field"><input inputMode="url" placeholder="https://…/v1/chat/completions" value={config.baseUrl} onChange={(event) => setConfig({ ...config, baseUrl: event.target.value })} /></div></label>
              <label>{t('settings.model')}<div className="field"><input placeholder={t('settings.modelPlaceholder')} value={config.model} onChange={(event) => setConfig({ ...config, model: event.target.value })} /></div></label>
              <label>{t('settings.contextWindow')}<div className="field"><input type="number" inputMode="numeric" min="8000" step="1000" placeholder="1000000" value={config.contextWindow ?? ''} onChange={(event) => { const raw = event.target.value; const parsed = Number(raw); setConfig({ ...config, contextWindow: raw === '' || !Number.isFinite(parsed) ? undefined : Math.floor(parsed) }) }} /></div></label>
              <label>{t('settings.compactionPercent')}<div className="field"><input type="number" inputMode="numeric" min="5" max="95" step="5" placeholder="30" value={config.compactionPercent ?? ''} onChange={(event) => { const raw = event.target.value; const parsed = Number(raw); setConfig({ ...config, compactionPercent: raw === '' || !Number.isFinite(parsed) ? undefined : Math.floor(parsed) }) }} /></div></label>
            </div>
          </section>
          <section className="settings-group" aria-label={t('settings.generation')}>
            <p className="settings-group-title">{t('settings.generation')}</p>
            <div className="reasoning-setting">
              <div><strong>{t('settings.effort')}</strong><small>{t('settings.effortHint')}</small></div>
              <div className="effort-options" role="group" aria-label={t('settings.effort')}>
                {(['none', 'low', 'high', 'max'] as const).map((option) => <button key={option} type="button" className={config.reasoningEffort === option ? 'active' : ''} aria-pressed={config.reasoningEffort === option} onClick={() => setConfig({ ...config, reasoningEffort: option })}>{t(`effort.${option}`)}</button>)}
              </div>
            </div>
          </section>
          <p className="security-note"><ShieldCheck size={15} />{t('settings.keyNote')}</p>
          <button className="save-button" type="submit">{t('settings.save')}<Check size={18} /></button>
        </form>
      </div>
    </main>}

    {versionsOpen && activeGift && <div className="sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setVersionsOpen(false) }}>
      <section className="bottom-sheet versions-sheet" role="dialog" aria-modal="true" aria-label={t('versions.title')}>
        <div className="sheet-handle" />
        <header><div><h2>{t('versions.title')}</h2><p>{activeGift.name}</p></div><button className="round-icon" aria-label={t('versions.close')} onClick={() => setVersionsOpen(false)}><X size={19} /></button></header>
        <div className="version-list">
          {versions.length === 0 ? <div className="empty-versions"><Clock3 size={25} /><p>{t('versions.empty')}</p></div> : versions.map((snapshot, index) => <div className="version-row" key={snapshot.id}>
            <span className="version-node">{index === 0 ? <Check size={15} /> : null}</span>
            <div><strong>{snapshot.message}</strong><small>{new Date(snapshot.createdAt).toLocaleString(locale)}</small></div>
            <button disabled={rollingBack || !snapshot.buildId} onClick={() => void rollback(snapshot)}>{t('versions.rollback')}</button>
          </div>)}
        </div>
      </section>
    </div>}

    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>
}
