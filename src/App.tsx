import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ImagePlus } from 'lucide-react'
import { Conversations } from './conversations'
import type { GiftLayer } from './agent/contracts'
import type { Conversation } from './conversations'
import { useBackGesture } from './components/backGesture'
import type { ActionEntry } from './components/workViews'
import { BootScreen, StorageGate } from './components/Startup'
import { Composer } from './components/Composer'
import { ConversationView } from './components/Conversation'
import { Drawer } from './components/Drawer'
import { DevelopmentDrawer } from './components/DevelopmentDrawer'
import { GitHubPage } from './components/GitHubPage'
import { ModelSettingsPage } from './components/ModelSettingsPage'
import { SettingsPage } from './components/SettingsPage'
import { WorkSessionPage } from './components/WorkSessionPage'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, giftState, giftStatus, giftTargets, runnable, statusText, workingLabel } from './giftPresentation'
import { installSquareWork, refreshSquareWorks } from './square'
import type { SquareWork } from './square'
import { detectLanguage, followSystemLanguage, localeOf, translate } from './i18n'
import type { Language, MessageKey } from './i18n'
import { COMPACTION_PERCENT, DEEPSEEK_CONTEXT_WINDOW, foreground, giftStore, preview } from './native'
import { useVoice } from './useVoice'
import { useBootstrap } from './useBootstrap'
import { useDrawerGesture } from './useDrawerGesture'
import type { AgentConfig, Gift } from './types'
import './styles.css'

/** What a removal takes away: the installed release, the development project, or the whole Gift. */
type RemovalScope = GiftLayer | 'all'

export default function App() {
  const [gifts, setGifts] = useState<Gift[]>([])
  const [notice, setNotice] = useState('')
  const [language, setLanguage] = useState<Language>(detectLanguage)
  /** The open conversation. Leaving its screen does not stop its agent. */
  const [active, setActive] = useState<Conversation>()
  const [input, setInput] = useState('')
  /** The Gift whose development progress page is open; the page replaces the chat and the drawer. */
  const [progressGiftId, setProgressGiftId] = useState<string>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<'root' | 'model' | 'github'>('root')
  const [config, setConfig] = useState<AgentConfig>({ apiKey: '', baseUrl: '', model: '', reasoningEffort: 'high', contextWindow: DEEPSEEK_CONTEXT_WINDOW, compactionPercent: COMPACTION_PERCENT })
  const [drawerQuery, setDrawerQuery] = useState('')
  /** The plus panel (image and camera actions) is on show above the composer. */
  const [plusOpen, setPlusOpen] = useState(false)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)

  // Revealing either drawer drops the keyboard and the plus panel; the composer's text stays.
  const { open: drawerSide, setOpen: setDrawerSide, dragging: drawerDragging, shellRef, leftDrawerRef, rightDrawerRef, touchHandlers } = useDrawerGesture(() => {
    composerRef.current?.blur()
    setPlusOpen(false)
  })
  const drawerOpen = drawerSide === 'left'
  const tasksOpen = drawerSide === 'right'
  const anyDrawerOpen = drawerSide !== undefined

  const t = useCallback((key: MessageKey, vars: Record<string, string | number> = {}) => translate(language, key, vars), [language])
  const locale = localeOf(language)
  const showError = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)), [])
  const { voice, speakingId, speechBusyId, toggleSpeech, startVoice, stopVoice } = useVoice({
    apiKey: config.apiKey, composerRef, setInput, setPlusOpen, notice: setNotice, showError, t,
  })

  const refreshGifts = useCallback(async () => {
    setGifts(await giftStore.listGifts())
  }, [])

  const [conversations] = useState(() => new Conversations())
  /** The work session on the progress page, and its Gift, while one is open. */
  const progress = progressGiftId ? conversations.peek(progressGiftId) : undefined
  const progressGift = progressGiftId ? gifts.find((gift) => gift.id === progressGiftId) : undefined
  useSyncExternalStore(conversations.subscribe, () => anyDrawerOpen || progress ? conversations.revision : active?.revision ?? conversations.revision)
  // Agents keep working with the app in the background: a foreground service holds the process and
  // the CPU while any of them works, and lets go once all are idle. Its notification names the live
  // step; the result one, posted if work ends while the user is away, says whether a reply is ready.
  const working = useSyncExternalStore(conversations.subscribe, useCallback(() => conversations.working, [conversations]))
  const liveStep = statusText(conversations.liveStatus, t) || t('notice.backgroundWorking')
  useEffect(() => {
    const done = t(conversations.lastReplyReady ? 'notice.replyReady' : 'notice.workEnded')
    void foreground.setActive(working, t('notice.backgroundWorking'), working ? undefined : done).catch(() => {})
  }, [working, t, conversations])
  useEffect(() => {
    if (working) void foreground.update(liveStep).catch(() => {})
  }, [working, liveStep])
  useEffect(() => {
    const listener = foreground.onStop(() => conversations.stopAll())
    return () => { void listener.then((handle) => handle.remove()) }
  }, [conversations])
  const { storageStatus, storageError, restored, forgetDraft, requestSharedStorage } = useBootstrap({
    input, conversations, setActive, setInput, setGifts, setConfig, showError,
  })

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])
  useEffect(() => {
    const showDrawer = () => setDrawerSide('left')
    window.addEventListener('craft:preview-open', showDrawer)
    return () => window.removeEventListener('craft:preview-open', showDrawer)
  }, [setDrawerSide])

  // Plans are durable even when their sessions are not running. Load them only when the
  // development drawer is used, not during every cold start.
  useEffect(() => {
    if (!tasksOpen) return
    for (const gift of gifts) {
      if (gift.hasWorkspace && giftState(gift) !== 'published') {
        void conversations.forGift(gift).load().catch(showError)
      }
    }
  }, [tasksOpen, gifts, conversations, showError])

  // Render immediately, then refresh the shared source clone and catalog in the background.
  const [squareWorks, setSquareWorks] = useState<SquareWork[]>([])
  const [squareState, setSquareState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [installingSquareId, setInstallingSquareId] = useState<string>()
  const loadSquareWorks = useCallback(async () => {
    try {
      setSquareWorks(await refreshSquareWorks())
      setSquareState('ready')
    } catch {
      setSquareState('error')
    }
  }, [setSquareWorks, setSquareState])
  useEffect(() => {
    let cancelled = false
    void refreshSquareWorks(true).then((loaded) => {
      if (cancelled) return
      setSquareWorks(loaded)
      setSquareState('ready')
    }, () => {
      if (!cancelled) setSquareState('error')
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!anyDrawerOpen && !plusOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setDrawerSide(undefined)
      setPlusOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [anyDrawerOpen, plusOpen, setDrawerSide])

  const { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest } = useConversationScroll({
    active, input, composerRef, settingsOpen: settingsOpen || progress !== undefined,
  })

  // System back gesture: the overlay on top closes first, then a pending confirmation; from the
  // assistant the app leaves the foreground.
  useBackGesture(anyDrawerOpen, () => setDrawerSide(undefined))
  useBackGesture(settingsOpen, () => {
    if (settingsSection === 'root') setSettingsOpen(false)
    else setSettingsSection('root')
  })
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(plusOpen, () => setPlusOpen(false))
  useBackGesture(progress !== undefined, () => setProgressGiftId(undefined))


  /** Persistent Gift mailbox: post returns immediately; completion reports arrive through Conversations. */
  const work = useCallback(async (action: 'start' | 'send' | 'status' | 'stop', brief?: string, gift?: Gift) => {
    if (action !== 'start' && !gift) throw new Error('Name the Gift work session')
    if (action === 'status' || action === 'stop') {
      const target = gift as Gift
      const conversation = conversations.forGift(target)
      await conversation.load()
      if (action === 'stop') {
        conversation.stop()
        return { status: 'stopped' as const, giftId: target.id, gift: target.name, queued: 0 }
      }
      return {
        status: conversation.busy ? 'running' as const : conversation.queued ? 'queued' as const : 'idle' as const,
        giftId: target.id, gift: target.name, queued: conversation.queued,
        todos: conversation.todos,
        report: conversation.messages.slice().reverse().find((message) => message.role === 'assistant')?.text,
      }
    }
    let target = gift
    if (target && !target.hasWorkspace) {
      target = await giftStore.restoreSquareWorkspace(target.id, t('square.snapshotMessage'))
      await refreshGifts()
    }
    const conversation = target ? conversations.forGift(target) : conversations.fresh()
    await conversation.load()
    const result = conversation.post(brief as string)
    if (target && action === 'start') conversations.general().showWork(target)
    return { ...result, giftId: target?.id, gift: target?.name }
  }, [conversations, refreshGifts, t])

  /**
   * Removes one layer of a Gift, or both: the installed release (`uninstall`), the development
   * project (`project`), or the whole Gift (`all`, the Square's Uninstall). A Gift left with
   * neither layer disappears from the registry; its session traces go with it. Rejects while the
   * Gift's own conversation is still working, so the assistant's manage tools report that too.
   */
  const removeGift = useCallback(async (gift: Gift, scope: RemovalScope) => {
    const session = conversations.peek(gift.id)
    if (session?.busy || session?.queued) throw new Error(t('notice.stopFirst'))
    await preview.closePreview()
    if (scope !== 'project' && (gift.releaseSnapshotId || !gift.hasWorkspace)) await giftStore.uninstallGift(gift.id)
    if (scope !== 'uninstall' && gift.hasWorkspace) await giftStore.deleteWorkspace(gift.id)
    const workspace = scope === 'uninstall' && gift.hasWorkspace
    if (!workspace) {
      conversations.remove(gift.id)
      forgetDraft(gift.id)
    }
    await refreshGifts()
    setNotice(t(scope === 'project' ? 'notice.projectDeleted' : 'notice.uninstalled', { name: gift.name }))
  }, [conversations, refreshGifts, forgetDraft, t])

  // Agents report to the app through the store; the report targets are wired once mounted.
  useEffect(() => {
    conversations.connect({ giftsChanged: refreshGifts, work, manageGift: removeGift })
  }, [conversations, refreshGifts, work, removeGift])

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

  /** The gallery's chosen image becomes the next message's attachment; re-picking replaces it. */
  const pickImage = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setPendingImage(String(reader.result))
    reader.onerror = () => setNotice(t('notice.imageFailed'))
    reader.readAsDataURL(file)
  }

  /** Stops the assistant and every work session it is supervising. */
  const stopAgent = () => {
    conversations.stopAll()
  }

  const saveSettings = async (event: FormEvent) => {
    event.preventDefault()
    await giftStore.setAgentConfig(config)
    setSettingsOpen(false)
    setNotice(t('notice.configSaved'))
  }

  /** Compiles and installs a repository work, then moves it into the installed Gift list. */
  const installFromSquare = async (work: SquareWork) => {
    if (installingSquareId) return
    setInstallingSquareId(work.id)
    try {
      const gift = await installSquareWork(work)
      await refreshGifts()
      setNotice(t('notice.installed', { name: gift.name }))
    } catch (error) {
      showError(error)
    } finally {
      setInstallingSquareId(undefined)
    }
  }

  /** Opens one of the Gift's builds, the newest by default. */
  const runGift = (gift: Gift, environment: 'release' | 'draft' = gift.releaseSnapshotId ? 'release' : 'draft') => {
    if (environment === 'release' ? !gift.releaseSnapshotId : !gift.hasDraft) return Promise.resolve()
    return (environment === 'release' ? preview.openRelease(gift.id, gift.name) : preview.openDraft(gift.id, gift.name)).catch(showError)
  }

  const busy = active?.busy ?? false
  const composerPlaceholder = t('composer.generalPlaceholder')
  const isHome = !!active?.isGeneral
  const needle = drawerQuery.trim().toLocaleLowerCase(locale)
  const drawerGifts = gifts.filter((gift) => !needle || gift.name.toLocaleLowerCase(locale).includes(needle)).sort(byDate)
  const developmentGifts = gifts.filter((gift) => {
    const live = conversations.peek(gift.id)
    return gift.hasWorkspace && (giftState(gift) !== 'published' || live?.busy || live?.queued)
  }).sort((a, b) => {
    const aLive = conversations.peek(a.id)
    const bLive = conversations.peek(b.id)
    return Number(!!(bLive?.busy || bLive?.queued)) - Number(!!(aLive?.busy || aLive?.queued)) || byDate(a, b)
  })
  const runningDevelopment = developmentGifts.filter((gift) => {
    const live = conversations.peek(gift.id)
    return live?.busy || live?.queued
  }).length
  const repositoryWorks = squareWorks.filter((work) =>
    !gifts.some((gift) => gift.squareId === work.id && gift.releaseSnapshotId) &&
    (!needle || work.name[language].toLocaleLowerCase(locale).includes(needle)))
  // What the text being typed would open: own Gifts by name. Matched here, without the model;
  // the message goes out only when nothing fits.
  const typed = isHome && input.trim().length <= 12 ? input.trim().toLocaleLowerCase(locale) : ''
  const quickMatches = typed
    ? gifts.filter((gift) => runnable(gift) && gift.name.toLocaleLowerCase(locale).includes(typed)).sort(byDate)
      .map((gift) => ({ key: gift.id, ...appearanceOf(gift, gifts), name: gift.name, hint: t('match.open'), run: () => void runGift(gift) })).slice(0, 4)
    : []
  /** Opens a Gift's development progress: its task plan, its live state and the steps of its runs. */
  const openProgress = (gift: Gift) => {
    setPlusOpen(false)
    void conversations.forGift(gift).load().catch(showError)
    setProgressGiftId(gift.id)
  }

  /** Captures a rear-camera photo with the native Camera plugin and attaches its data URL. */
  const takePhoto = async () => {
    try {
      const photo = await NativeCamera.getPhoto({ quality: 90, resultType: CameraResultType.DataUrl, source: CameraSource.Camera })
      if (!photo.dataUrl) throw new Error(t('notice.imageFailed'))
      setPendingImage(photo.dataUrl)
    } catch (error) {
      if (error instanceof Error && /cancel/i.test(error.message)) return
      showError(error)
    }
  }
  // The plus panel's actions attach an existing image or capture one with the camera.
  const plusEntries: ActionEntry[] = [
    { key: 'image', Icon: ImagePlus, tone: 'accent', name: t('composer.attach'), run: () => imageInputRef.current?.click() },
    { key: 'camera', Icon: Camera, tone: 'accent', name: t('composer.camera'), run: () => void takePhoto() },
  ]

  /** A welcome suggestion fills the assistant's composer. */
  const startSuggestion = (prompt: string) => {
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  // Storage state unknown on cold start or the saved session not applied yet: show a quiet splash
  // instead of flashing a default screen or the authorize gate for the bridge round-trips.
  if (!restored && !storageError && storageStatus?.granted !== false) return <BootScreen />

  if (!storageStatus?.granted) return <StorageGate status={storageStatus} error={storageError} onAuthorize={() => void requestSharedStorage()} t={t} />


  // How close the context is to its compaction trigger after the latest completed reply.
  const lastContextTokens = active
    ? [...active.messages].reverse().find((message) => message.role === 'assistant' && message.usage?.context)?.usage?.context
    : undefined
  const triggerTokens = (config.contextWindow && config.contextWindow > 0 ? config.contextWindow : DEEPSEEK_CONTEXT_WINDOW)
    * (config.compactionPercent && config.compactionPercent > 0 ? config.compactionPercent : COMPACTION_PERCENT) / 100
  const contextPercent = lastContextTokens && triggerTokens > 0
    ? Math.min(100, lastContextTokens / triggerTokens * 100)
    : undefined

  return <div ref={shellRef} className="app-shell"
    data-left-drawer={drawerDragging === 'left' ? 'dragging' : drawerOpen ? 'open' : 'closed'}
    data-right-drawer={drawerDragging === 'right' ? 'dragging' : tasksOpen ? 'open' : 'closed'} {...touchHandlers}>
    {!settingsOpen && active && !progress && <>
    <main className="screen craft-screen" inert={anyDrawerOpen}>
      <ConversationView active={active} gifts={gifts} locale={locale}
        speakingId={speakingId} speechBusyId={speechBusyId} onToggleSpeech={(id, text) => void toggleSpeech(id, text)}
        onRunGift={(gift) => void runGift(gift)} onSuggestion={startSuggestion}
        sessionOf={(id) => conversations.peek(id)} onGiftProgress={openProgress}
        atBottom={atBottom} onScrollToLatest={scrollToLatest} conversationRef={conversationRef} onScroll={onConversationScroll} t={t} />

      <Composer input={input} onInput={setInput} onSend={send} busy={busy} onStop={stopAgent}
        placeholder={composerPlaceholder}
        tips={[t('composer.tip.drawer'), t('composer.tip.create'), t('composer.tip.square'), t('composer.tip.voice'), t('composer.tip.image')]} plusOpen={plusOpen} onPlusOpen={setPlusOpen}
        voice={voice} onVoice={() => { if (voice === 'recording') void stopVoice(); else void startVoice() }}
        pendingImage={pendingImage} onPickImage={pickImage} onRemoveImage={() => setPendingImage(undefined)}
        matches={quickMatches} plusEntries={plusEntries}
        contextPercent={contextPercent} composerRef={composerRef} imageInputRef={imageInputRef} t={t} />
    </main>
    <Drawer drawerRef={leftDrawerRef} inert={(!drawerOpen && drawerDragging !== 'left') || settingsOpen || progress !== undefined}
      query={drawerQuery} onOpenSettings={() => { setSettingsSection('root'); setSettingsOpen(true) }}
      rows={drawerGifts.map((gift) => {
        const { Icon, tone } = appearanceOf(gift, gifts)
        const live = conversations.peek(gift.id)
        const target = giftTargets(gift, live)
        return { id: gift.id, icon: Icon, tone, name: gift.name, status: giftStatus(gift, t, locale), working: live && workingLabel(live, t),
          onOpen: target === 'progress' ? () => openProgress(gift) : target === 'run' ? () => { void runGift(gift) } : undefined }
      })}
      onQuery={setDrawerQuery}
      repositoryState={squareState}
      repositoryRows={repositoryWorks.map((work) => ({
        id: work.id, icon: work.icon, tone: work.tone, name: work.name[language], description: work.description[language],
        installing: installingSquareId === work.id, disabled: installingSquareId !== undefined,
        onInstall: () => void installFromSquare(work),
      }))}
      onRetryRepository={() => { setSquareState('loading'); void loadSquareWorks() }}
      emptyLabel={t(needle ? 'drawer.noResults' : 'drawer.empty')}
      t={t} />
    <DevelopmentDrawer drawerRef={rightDrawerRef} inert={(!tasksOpen && drawerDragging !== 'right') || settingsOpen || progress !== undefined}
      rows={developmentGifts.map((gift) => {
        const { Icon, tone } = appearanceOf(gift, gifts)
        const live = conversations.peek(gift.id)
        return { id: gift.id, icon: Icon, tone, name: gift.name, status: giftStatus(gift, t, locale),
          working: live && workingLabel(live, t), todos: live?.todos ?? [] }
      })}
      running={runningDevelopment} onOpen={(id) => {
        const gift = gifts.find((candidate) => candidate.id === id)
        if (gift) openProgress(gift)
      }} t={t} />
    </>}
    {!settingsOpen && progress && progressGift && <WorkSessionPage conversation={progress} gift={progressGift} locale={locale}
      waitingConfirmation={active?.confirmation !== undefined} onBack={() => setProgressGiftId(undefined)}
      onRun={runnable(progressGift) ? () => void runGift(progressGift) : undefined} t={t} />}


    {settingsOpen && settingsSection === 'root' && <SettingsPage
      modelLabel={config.model}
      onOpenModel={() => setSettingsSection('model')}
      onOpenGitHub={() => setSettingsSection('github')}
      onBack={() => setSettingsOpen(false)}
      t={t} />}
    {settingsOpen && settingsSection === 'github' && <GitHubPage
      onBack={() => setSettingsSection('root')}
      t={t} />}
    {settingsOpen && settingsSection === 'model' && <ModelSettingsPage
      config={config}
      onConfig={setConfig}
      onSave={(event) => void saveSettings(event)}
      onBack={() => setSettingsSection('root')}
      t={t} />}
    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>
}
