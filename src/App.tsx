import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ChevronRight, FolderGit2, ImagePlus, Menu, MoreHorizontal, Play, Trash2 } from 'lucide-react'
import { Conversations, NEW_GIFT_KEY } from './conversations'
import type { GiftLayer } from './agent/hooks'
import type { Conversation } from './conversations'
import { PageHeader } from './components/PageHeader'
import { useBackGesture } from './components/backGesture'
import type { QuickEntry } from './components/workBits'
import { BootScreen, StorageGate } from './components/StorageGate'
import { Composer } from './components/Composer'
import { ConversationView } from './components/Conversation'
import { Drawer } from './components/Drawer'
import { ManageSheet } from './components/ManageSheet'
import { VersionsSheet } from './components/VersionsSheet'
import { buildVersionGroups } from './versionGroups'
import { SquarePage } from './pages/SquarePage'
import { SettingsPage } from './pages/SettingsPage'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, giftStatus, runnable, workBySquareId, workingLabel } from './giftLabels'
import { detectLanguage, followSystemLanguage, localeOf, translate } from './i18n'
import type { Language, MessageKey } from './i18n'
import { bridge, giftStore, runtime } from './native/craft'
import type { PreviewAction } from './native/craft'
import { squareWorks } from './square/catalog'
import type { SquareWork } from './square/catalog'
import { useVoice } from './useVoice'
import { useSquareWorks } from './useSquareWorks'
import { useBootstrap } from './useBootstrap'
import type { AgentConfig, Gift, Snapshot } from './types'
import './styles.css'

/** What a removal takes away: the installed release, the development project, or the whole Gift. */
type RemovalScope = GiftLayer | 'all'

export default function App() {
  const [gifts, setGifts] = useState<Gift[]>([])
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [squareOpen, setSquareOpen] = useState(false)
  const [notice, setNotice] = useState('')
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
  /** The plus panel (attachments and quick access) is on show above the composer. */
  const [plusOpen, setPlusOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  /** Snapshots of the Gift they were listed for, so a history never shows another Gift's. */
  const [versions, setVersions] = useState<{ giftId: string; snapshots: Snapshot[] }>()
  /** The Gift, or Square work, whose version history is open. */
  const [versionsTarget, setVersionsTarget] = useState<{ gift: Gift } | { work: SquareWork }>()
  /** The Gift whose installed release and development project the manage sheet acts on. */
  const [manageTarget, setManageTarget] = useState<Gift>()
  /** The removal armed for its confirming second tap (manage sheet, Gift menu); resets after 3s. */
  const [confirmAction, setConfirmAction] = useState<GiftLayer>()
  const [deleting, setDeleting] = useState(false)
  const [rollingBack, setRollingBack] = useState(false)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  const imageInputRef = useRef<HTMLInputElement>(null)
  /** Gift whose conversation was opened by its preview's Develop item; back returns to that preview. */
  const previewOrigin = useRef<string | undefined>(undefined)
  const composerRef = useRef<HTMLTextAreaElement>(null)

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
  useSyncExternalStore(conversations.subscribe, () => conversations.revision)
  const { storageStatus, storageError, restored, draftFor, adoptDraft, rememberOpened, savePinned, forgetDraft, forgetOpened, requestSharedStorage } = useBootstrap({
    active, input, conversations, setActive, setInput, setGifts, setConfig, setOpened, setPinned, showError,
  })
  const activeGift = active?.gift && (gifts.find((gift) => gift.id === active.gift?.id) ?? active.gift)

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!toolsOpen && !versionsTarget && !drawerOpen && !plusOpen && !manageTarget) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setToolsOpen(false)
      setVersionsTarget(undefined)
      setDrawerOpen(false)
      setPlusOpen(false)
      setManageTarget(undefined)
      setConfirmAction(undefined)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [toolsOpen, versionsTarget, drawerOpen, plusOpen, manageTarget])

  const { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest } = useConversationScroll({
    active, input, composerRef, settingsOpen, squareOpen,
  })

  // Only the conversation on screen may have a preview open over it; see conversations.ts.
  const conversationOpen = !!active && !settingsOpen && !squareOpen && !drawerOpen
  useEffect(() => {
    if (!active) return
    active.setVisible(conversationOpen)
    return () => active.setVisible(false)
  }, [active, conversationOpen])

  // The snapshots of the Gift a history belongs to, when it has a project; a Square work's own
  // releases come from its catalogue instead.
  useEffect(() => {
    if (!versionsTarget) return
    const gift = 'gift' in versionsTarget ? versionsTarget.gift : gifts.find((candidate) => candidate.squareId === versionsTarget.work.id)
    if (!gift?.hasWorkspace) return
    void giftStore.listSnapshots(gift.id).then((snapshots) => setVersions({ giftId: gift.id, snapshots })).catch(showError)
  }, [versionsTarget, gifts, showError])

  const showConversation = useCallback(async (conversation: Conversation) => {
    setActive(conversation)
    setInput(draftFor(conversation.key))
    setPendingImage(undefined)
    setToolsOpen(false)
    setDrawerOpen(false)
    setSquareOpen(false)
    setPlusOpen(false)
    pinToBottom()
    await conversation.load()
  }, [pinToBottom, draftFor])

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
  useBackGesture(versionsTarget !== undefined, () => setVersionsTarget(undefined))
  useBackGesture(manageTarget !== undefined, () => { setManageTarget(undefined); setConfirmAction(undefined) })
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(plusOpen, () => setPlusOpen(false))

  const openDrawer = () => {
    composerRef.current?.blur()
    setToolsOpen(false)
    setPlusOpen(false)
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

  /**
   * Removes one layer of a Gift, or both: the installed release (`uninstall`), the development
   * project (`project`), or the whole Gift (`all`, the Square's Uninstall). A Gift left with
   * neither layer disappears from the registry; its session traces go with it. Rejects while the
   * Gift's own conversation is still working, so the assistant's manage tools report that too.
   */
  const removeGift = useCallback(async (gift: Gift, scope: RemovalScope) => {
    if (conversations.peek(gift.id)?.busy) throw new Error(t('notice.stopFirst'))
    await runtime.closePreview()
    if (scope !== 'project' && (gift.releaseSnapshotId || !gift.hasWorkspace)) await giftStore.uninstallGift(gift.id)
    if (scope !== 'uninstall' && gift.hasWorkspace) await giftStore.deleteWorkspace(gift.id)
    const installed = scope !== 'all' && !!gift.releaseSnapshotId
    const workspace = scope === 'uninstall' && gift.hasWorkspace
    if (!workspace) {
      conversations.remove(gift.id)
      forgetDraft(gift.id)
      if (previewOrigin.current === gift.id) previewOrigin.current = undefined
      if (active?.gift?.id === gift.id) openGeneral()
    }
    if (!installed && !workspace) forgetOpened(gift.id)
    setManageTarget((current) => current?.id === gift.id ? undefined : current)
    setConfirmAction(undefined)
    setToolsOpen(false)
    await refreshGifts()
    setNotice(t(scope === 'project' ? 'notice.projectDeleted' : 'notice.uninstalled', { name: gift.name }))
  }, [active, conversations, openGeneral, refreshGifts, forgetDraft, forgetOpened, t])

  // Agents report to the app through the store; the report targets are wired once mounted.
  useEffect(() => {
    conversations.connect({ giftsChanged: refreshGifts, bound: adoptDraft, startGift, manageGift: removeGift })
  }, [conversations, refreshGifts, startGift, removeGift, adoptDraft])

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
      setVersions({ giftId: activeGift.id, snapshots: await giftStore.listSnapshots(activeGift.id) })
      await refreshGifts()
      setVersionsTarget(undefined)
      active.append('assistant', t('rollback.message', { message: snapshot.message }))
    } catch (error) {
      active.append('assistant', error instanceof Error ? error.message : String(error))
    } finally {
      setRollingBack(false)
    }
  }

  /** The manage sheet's and the Gift menu's removal: a first tap arms it, the second within 3s performs it. */
  const manageGift = async (gift: Gift, action: GiftLayer) => {
    if (deleting) return
    if (confirmAction !== action) {
      setConfirmAction(action)
      return
    }
    setDeleting(true)
    try {
      await removeGift(gift, action)
    } catch (error) {
      showError(error)
    } finally {
      setDeleting(false)
    }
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

  const { squareBusy, squareConfirm, setSquareConfirm, squareInstalled, installSquareWork, openSquareWork, uninstallSquareWork, developWork, squareJob } = useSquareWorks({
    gifts, apiKey: config.apiKey, conversations, onDevelopFromPreview: (id) => { previewOrigin.current = id }, runGift, removeGift, showConversation, refreshGifts,
    notice: setNotice, showError, t,
  })

  // A removal stays armed for its confirming second tap for 3s only.
  useEffect(() => {
    if (!confirmAction && !squareConfirm) return
    const timeout = setTimeout(() => { setConfirmAction(undefined); setSquareConfirm(undefined) }, 3000)
    return () => clearTimeout(timeout)
  }, [confirmAction, squareConfirm, setSquareConfirm])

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
        // Only a Square bundle can recreate sources that were deleted with the project.
        const work = gift?.squareId ? workBySquareId.get(gift.squareId) : undefined
        if (work) void developWork(work, true)
        else setNotice(t('notice.noSources'))
        return
      }
      // The preview window closed itself; the release goes and the toast reports it over the app.
      if (action.action === 'uninstall') {
        if (gift) void removeGift(gift, 'uninstall').catch(showError)
        return
      }
      const next = action.action === 'unpin' ? pinned.filter((id) => id !== action.giftId)
        : pinned.includes(action.giftId) ? pinned : [...pinned, action.giftId]
      savePinned(next)
    }
  })

  const busy = active?.busy ?? false
  const composerPlaceholder = activeGift
    ? t('composer.giftPlaceholder')
    : active?.isNew ? t('composer.placeholder') : t('composer.generalPlaceholder')
  // The conversation of a Gift not created yet has no drawer entry of its own; it shows there once
  // started, so an agent left working in it can be found again. "+" starts another one.
  const newGiftWork = conversations.peek(NEW_GIFT_KEY)
  const newGiftStarted = !!newGiftWork && (newGiftWork.busy || newGiftWork.messages.length > 0)
  const newGiftWorking = newGiftWork && workingLabel(newGiftWork, t)
  const isHome = !!active?.isGeneral
  const needle = drawerQuery.trim().toLocaleLowerCase(locale)
  const drawerGifts = gifts.filter((gift) => !needle || gift.name.toLocaleLowerCase(locale).includes(needle)).sort(byDate)
  // What the text being typed on the home chat would open: own Gifts by name, then Square works
  // not installed yet. Matched here, without the model; the message goes out only when nothing fits.
  const typed = isHome && input.trim().length <= 12 ? input.trim().toLocaleLowerCase(locale) : ''
  const quickMatches = typed ? [
    ...gifts.filter((gift) => runnable(gift) && gift.name.toLocaleLowerCase(locale).includes(typed)).sort(byDate)
      .map((gift) => ({ key: gift.id, ...appearanceOf(gift, gifts), name: gift.name, hint: t('match.open'), run: () => void runGift(gift) })),
    ...squareWorks.filter((work) => !squareInstalled(work.id) && t(`square.${work.id}.name`).toLocaleLowerCase(locale).includes(typed))
      .map((work) => ({ key: work.id, Icon: work.icon, tone: work.tone, name: t(`square.${work.id}.name`), hint: t('match.square'), run: () => void openSquareWork(work) })),
  ].slice(0, 4) : []
  // Quick access lists the works the user kept and, apart from those, the ones opened so far in the
  // order of their first open. A Square work opens as the Gift it was installed as.
  const quickEntry = (id: string): QuickEntry | undefined => {
    const gift = gifts.find((candidate) => candidate.id === id)
    return gift && runnable(gift) ? { key: id, ...appearanceOf(gift, gifts), name: gift.name, run: () => void runGift(gift) } : undefined
  }
  const keptEntries = pinned.map(quickEntry).filter((entry): entry is QuickEntry => entry !== undefined)
  const recentEntries = Object.keys(opened).filter((id) => !pinned.includes(id)).sort((a, b) => opened[b] - opened[a])
    .map(quickEntry).filter((entry): entry is QuickEntry => entry !== undefined).slice(0, 8)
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
  const plusEntries: QuickEntry[] = [
    { key: 'image', Icon: ImagePlus, tone: 'accent', name: t('composer.attach'), run: () => imageInputRef.current?.click() },
    { key: 'camera', Icon: Camera, tone: 'accent', name: t('composer.camera'), run: () => void takePhoto() },
  ]

  /** A welcome suggestion fills the composer; a new-Gift suggestion starts its fresh conversation first. */
  const startSuggestion = (prompt: string) => {
    if (active?.isNew) newGift()
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  // Storage state unknown on cold start or the saved session not applied yet: show a quiet splash
  // instead of flashing a default screen or the authorize gate for the bridge round-trips.
  if (!restored && !storageError && storageStatus?.granted !== false) return <BootScreen />

  if (!storageStatus?.granted) return <StorageGate status={storageStatus} error={storageError} onAuthorize={() => void requestSharedStorage()} t={t} />

  const versionGroups = versionsTarget
    ? buildVersionGroups({ target: versionsTarget, versions, gifts, locale, t, onRollback: (snapshot) => void rollback(snapshot) })
    : []

  return <div className="app-shell">
    {!settingsOpen && !squareOpen && active && <main className="screen craft-screen">
      <PageHeader
        title={activeGift?.name ?? (active.isNew ? t('workspace.newGift') : t('workspace.general'))}
        subtitle={activeGift ? giftStatus(activeGift, t, locale) : active.isNew ? t('workspace.newGiftHint') : t('workspace.generalHint')}
        leading={<button className="page-back" aria-label={t('drawer.title')} aria-expanded={drawerOpen} onClick={openDrawer}><Menu size={24} /></button>}
        trailing={activeGift && <button className="workspace-more" aria-label={t('menu.more')} aria-expanded={toolsOpen} onClick={() => setToolsOpen(true)}><MoreHorizontal size={23} /></button>} />

      <ConversationView active={active} gifts={gifts} locale={locale}
        speakingId={speakingId} speechBusyId={speechBusyId} onToggleSpeech={(id, text) => void toggleSpeech(id, text)}
        onRunGift={(gift) => void runGift(gift)} onOpenGift={openGift} onNewGift={newGift} onSuggestion={startSuggestion}
        atBottom={atBottom} onScrollToLatest={scrollToLatest} conversationRef={conversationRef} onScroll={onConversationScroll} t={t} />

      <Composer input={input} onInput={setInput} onSend={send} busy={busy} onStop={stopAgent}
        placeholder={composerPlaceholder} plusOpen={plusOpen} onPlusOpen={setPlusOpen}
        voice={voice} onVoice={() => { if (voice === 'recording') void stopVoice(); else void startVoice() }}
        pendingImage={pendingImage} onPickImage={pickImage} onRemoveImage={() => setPendingImage(undefined)}
        matches={quickMatches} plusEntries={plusEntries} keptEntries={keptEntries} recentEntries={recentEntries}
        composerRef={composerRef} imageInputRef={imageInputRef} t={t} />
    </main>}

    {squareOpen && <SquarePage
      busy={squareBusy}
      confirming={squareConfirm}
      locale={locale}
      onBack={() => { setSquareOpen(false); setSquareConfirm(undefined) }}
      onOpen={(work) => void openSquareWork(work)}
      onInstall={(work) => void squareJob(() => installSquareWork(work))}
      onVersions={(work) => setVersionsTarget({ work })}
      onUninstall={(work) => void uninstallSquareWork(work)}
      isInstalled={(work) => squareInstalled(work.id)}
      t={t} />}

    {drawerOpen && <Drawer
      homeActive={isHome}
      query={drawerQuery}
      rows={drawerGifts.map((gift) => {
        const { Icon, tone } = appearanceOf(gift, gifts)
        const live = conversations.peek(gift.id)
        return { id: gift.id, icon: Icon, tone, name: gift.name, status: giftStatus(gift, t, locale), working: live && workingLabel(live, t) }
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
          <button role="menuitem" onClick={() => { setToolsOpen(false); setVersionsTarget({ gift: activeGift }) }}><FolderGit2 size={18} /><span>{t('menu.versions')}</span><ChevronRight size={15} /></button>
          {activeGift.releaseSnapshotId && <button role="menuitem" onClick={() => { setToolsOpen(false); void runGift(activeGift, 'release') }}><Play size={18} /><span>{t('menu.openRelease')}</span><ChevronRight size={15} /></button>}
          {activeGift.hasDraft && <button role="menuitem" onClick={() => { setToolsOpen(false); void runGift(activeGift, 'draft') }}><Play size={18} /><span>{t('menu.openDraft')}</span><ChevronRight size={15} /></button>}
          {activeGift.hasWorkspace && <button role="menuitem" className={`danger-menu-item ${confirmAction === 'project' ? 'confirming' : ''}`}
            onClick={() => void manageGift(activeGift, 'project')}><Trash2 size={18} /><span>{t(confirmAction === 'project' ? 'manage.projectConfirm' : 'manage.deleteProject')}</span></button>}
        </>}
      </section>
    </>}

    {settingsOpen && <SettingsPage
      config={config}
      onConfig={setConfig}
      onSave={(event) => void saveSettings(event)}
      onBack={() => setSettingsOpen(false)}
      t={t} />}

    {versionsTarget && <VersionsSheet
      title={t('versions.title')}
      subtitle={'gift' in versionsTarget ? versionsTarget.gift.name : `${t(`square.${versionsTarget.work.id}.name`)} · ${t('square.author', { name: versionsTarget.work.author })}`}
      groups={versionGroups}
      busy={rollingBack}
      empty={t('versions.empty')}
      onClose={() => setVersionsTarget(undefined)}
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
