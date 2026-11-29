import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ImagePlus, Menu, MoreHorizontal } from 'lucide-react'
import { Conversations } from './conversations'
import type { GiftLayer } from './agent/contracts'
import type { Conversation } from './conversations'
import { PageHeader } from './components/PageHeader'
import { useBackGesture } from './components/backGesture'
import type { QuickEntry } from './components/workViews'
import { BootScreen, StorageGate } from './components/Startup'
import { Composer } from './components/Composer'
import { ConversationView } from './components/Conversation'
import { Drawer } from './components/Drawer'
import { ManageSheet } from './components/ManageSheet'
import { VersionsSheet } from './components/VersionsSheet'
import { buildVersionGroups } from './versionGroups'
import { SettingsPage } from './pages/SettingsPage'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, giftStatus, runnable, workBySquareId, workingLabel } from './giftPresentation'
import { detectLanguage, followSystemLanguage, localeOf, translate } from './i18n'
import type { Language, MessageKey } from './i18n'
import { bridge, giftStore, preview } from './native/craft'
import type { PreviewAction } from './native/craft'
import { useVoice } from './useVoice'
import { useBootstrap } from './useBootstrap'
import type { AgentConfig, Gift, Snapshot } from './types'
import './styles.css'

/** What a removal takes away: the installed release, the development project, or the whole Gift. */
type RemovalScope = GiftLayer | 'all'

export default function App() {
  const [gifts, setGifts] = useState<Gift[]>([])
  const [drawerOpen, setDrawerOpen] = useState(false)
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
  /** Snapshots of the Gift whose version history is open. */
  const [versions, setVersions] = useState<{ giftId: string; snapshots: Snapshot[] }>()
  const [versionsTarget, setVersionsTarget] = useState<{ gift: Gift }>()
  const [rollingBack, setRollingBack] = useState(false)
  /** The Gift whose installed release and development project the manage sheet acts on. */
  const [manageTarget, setManageTarget] = useState<Gift>()
  /** The removal armed for its confirming second tap (manage sheet, Gift menu); resets after 3s. */
  const [confirmAction, setConfirmAction] = useState<GiftLayer>()
  const [deleting, setDeleting] = useState(false)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  const imageInputRef = useRef<HTMLInputElement>(null)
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
  useSyncExternalStore(conversations.subscribe, () => drawerOpen ? conversations.revision : active?.revision ?? conversations.revision)
  const { storageStatus, storageError, restored, rememberOpened, savePinned, forgetDraft, forgetOpened, requestSharedStorage } = useBootstrap({
    input, conversations, setActive, setInput, setGifts, setConfig, setOpened, setPinned, showError,
  })

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!drawerOpen && !plusOpen && !manageTarget && !versionsTarget) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setDrawerOpen(false)
      setPlusOpen(false)
      setManageTarget(undefined)
      setVersionsTarget(undefined)
      setConfirmAction(undefined)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [drawerOpen, plusOpen, manageTarget, versionsTarget])

  const { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest } = useConversationScroll({
    active, input, composerRef, settingsOpen,
  })

  // The assistant on screen may have a preview open over it; background work sessions wait only for Craft.
  const conversationOpen = !!active && !settingsOpen && !drawerOpen
  useEffect(() => {
    if (!active) return
    active.setVisible(conversationOpen)
    return () => active.setVisible(false)
  }, [active, conversationOpen])



  useEffect(() => {
    if (!versionsTarget) return
    const gift = versionsTarget.gift
    if (!gift.hasWorkspace) return
    void giftStore.listSnapshots(gift.id).then((snapshots) => setVersions({ giftId: gift.id, snapshots })).catch(showError)
  }, [versionsTarget, showError])

  // System back gesture: the overlay on top closes first, then a pending confirmation; from the
  // assistant the app leaves the foreground.
  useBackGesture(drawerOpen, () => setDrawerOpen(false))
  useBackGesture(settingsOpen, () => setSettingsOpen(false))
  useBackGesture(versionsTarget !== undefined, () => setVersionsTarget(undefined))
  useBackGesture(manageTarget !== undefined, () => { setManageTarget(undefined); setConfirmAction(undefined) })
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(plusOpen, () => setPlusOpen(false))

  const openDrawer = () => {
    composerRef.current?.blur()
    setPlusOpen(false)
    setDrawerOpen(true)
  }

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
        report: conversation.messages.slice().reverse().find((message) => message.role === 'assistant')?.text,
      }
    }
    let target = gift
    if (target && !target.hasWorkspace) {
      const square = target.squareId ? workBySquareId.get(target.squareId) : undefined
      if (!square) throw new Error(t('notice.noSources'))
      target = await giftStore.restoreSquareWorkspace(target.id, (await square.load()).files, t('square.snapshotMessage'))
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
    const installed = scope !== 'all' && !!gift.releaseSnapshotId
    const workspace = scope === 'uninstall' && gift.hasWorkspace
    if (!workspace) {
      conversations.remove(gift.id)
      forgetDraft(gift.id)
    }
    if (!installed && !workspace) forgetOpened(gift.id)
    setManageTarget((current) => current?.id === gift.id ? undefined : current)
    setVersionsTarget((current) => current?.gift.id === gift.id ? undefined : current)
    setConfirmAction(undefined)
    await refreshGifts()
    setNotice(t(scope === 'project' ? 'notice.projectDeleted' : 'notice.uninstalled', { name: gift.name }))
  }, [conversations, refreshGifts, forgetDraft, forgetOpened, t])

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

  /** Rolls the managed Gift back to a stored snapshot; the result is reported in the assistant. */
  const rollback = async (snapshot: Snapshot) => {
    if (!versionsTarget || rollingBack) return
    const gift = versionsTarget.gift
    if (conversations.peek(gift.id)?.busy) { setNotice(t('notice.stopFirst')); return }
    setRollingBack(true)
    try {
      await giftStore.rollback(gift.id, snapshot.id)
      const snapshots = await giftStore.listSnapshots(gift.id)
      setVersions({ giftId: gift.id, snapshots })
      await refreshGifts()
      setVersionsTarget(undefined)
      active?.append('assistant', t('rollback.message', { message: snapshot.message }))
    } catch (error) {
      showError(error)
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
    return (environment === 'release' ? preview.openRelease(gift.id, gift.name) : preview.openDraft(gift.id, gift.name)).catch(showError)
  }


  // A removal stays armed for its confirming second tap for 3s only.
  useEffect(() => {
    if (!confirmAction) return
    const timeout = setTimeout(() => setConfirmAction(undefined), 3000)
    return () => clearTimeout(timeout)
  }, [confirmAction])

  // The preview window's menu reports through the native plugin; the handler lives in a ref so the
  // listener is registered once.
  const previewActionRef = useRef<(action: PreviewAction) => void>(() => {})
  useEffect(() => {
    const registered = bridge.preview.addListener('previewAction', (action) => previewActionRef.current(action))
    return () => { void registered.then((handle) => handle.remove()) }
  }, [])
  useEffect(() => {
    previewActionRef.current = (action) => {
      if (action.action === 'uninstall') {
        const gift = gifts.find((candidate) => candidate.id === action.giftId)
        if (gift) void removeGift(gift, 'uninstall').catch(showError)
        return
      }
      const next = action.action === 'unpin' ? pinned.filter((id) => id !== action.giftId)
        : pinned.includes(action.giftId) ? pinned : [...pinned, action.giftId]
      savePinned(next)
    }
  })

  const busy = active?.busy ?? false
  const composerPlaceholder = t('composer.generalPlaceholder')
  const isHome = !!active?.isGeneral
  const needle = gifts.length > 5 ? drawerQuery.trim().toLocaleLowerCase(locale) : ''
  const drawerGifts = gifts.filter((gift) => !needle || gift.name.toLocaleLowerCase(locale).includes(needle)).sort(byDate)
  // What the text being typed would open: own Gifts by name. Matched here, without the model;
  // the message goes out only when nothing fits.
  const typed = isHome && input.trim().length <= 12 ? input.trim().toLocaleLowerCase(locale) : ''
  const quickMatches = typed
    ? gifts.filter((gift) => runnable(gift) && gift.name.toLocaleLowerCase(locale).includes(typed)).sort(byDate)
      .map((gift) => ({ key: gift.id, ...appearanceOf(gift, gifts), name: gift.name, hint: t('match.open'), run: () => void runGift(gift) })).slice(0, 4)
    : []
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

  /** A welcome suggestion fills the assistant's composer. */
  const startSuggestion = (prompt: string) => {
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  // Storage state unknown on cold start or the saved session not applied yet: show a quiet splash
  // instead of flashing a default screen or the authorize gate for the bridge round-trips.
  if (!restored && !storageError && storageStatus?.granted !== false) return <BootScreen />

  if (!storageStatus?.granted) return <StorageGate status={storageStatus} error={storageError} onAuthorize={() => void requestSharedStorage()} t={t} />


  const versionGroups = versionsTarget
    ? buildVersionGroups({ gift: versionsTarget.gift, snapshots: versions?.giftId === versionsTarget.gift.id ? versions.snapshots : [], locale, t, onRollback: (snapshot) => void rollback(snapshot) })
    : []

  return <div className="app-shell">
    {!settingsOpen && active && <main className="screen craft-screen">
      <PageHeader
        title={t('workspace.general')}
        subtitle={t('workspace.generalHint')}
        leading={<button className="page-back" aria-label={t('drawer.title')} aria-expanded={drawerOpen} onClick={openDrawer}><Menu size={24} /></button>}
        trailing={<button className="workspace-more" aria-label={t('profile.model')} onClick={() => setSettingsOpen(true)}><MoreHorizontal size={24} /></button>} />

      <ConversationView active={active} gifts={gifts} locale={locale}
        speakingId={speakingId} speechBusyId={speechBusyId} onToggleSpeech={(id, text) => void toggleSpeech(id, text)}
        onRunGift={(gift) => void runGift(gift)} onSuggestion={startSuggestion}
        atBottom={atBottom} onScrollToLatest={scrollToLatest} conversationRef={conversationRef} onScroll={onConversationScroll} t={t} />

      <Composer input={input} onInput={setInput} onSend={send} busy={busy} onStop={stopAgent}
        placeholder={composerPlaceholder} plusOpen={plusOpen} onPlusOpen={setPlusOpen}
        voice={voice} onVoice={() => { if (voice === 'recording') void stopVoice(); else void startVoice() }}
        pendingImage={pendingImage} onPickImage={pickImage} onRemoveImage={() => setPendingImage(undefined)}
        matches={quickMatches} plusEntries={plusEntries} keptEntries={keptEntries} recentEntries={recentEntries}
        composerRef={composerRef} imageInputRef={imageInputRef} t={t} />
    </main>}


    {drawerOpen && <Drawer
      query={drawerQuery}
      showSearch={gifts.length > 5}
      rows={drawerGifts.map((gift) => {
        const { Icon, tone } = appearanceOf(gift, gifts)
        const live = conversations.peek(gift.id)
        return { id: gift.id, icon: Icon, tone, name: gift.name, status: giftStatus(gift, t, locale), disabled: !runnable(gift), working: live && workingLabel(live, t) }
      })}
      onQuery={setDrawerQuery}
      onOpenGift={(id) => {
        const gift = gifts.find((candidate) => candidate.id === id)
        if (gift && runnable(gift)) void runGift(gift)
      }}
      onManageGift={(id) => {
        const gift = gifts.find((candidate) => candidate.id === id)
        if (!gift) return
        setManageTarget(gift)
        setConfirmAction(undefined)
      }}
      onClose={() => setDrawerOpen(false)}
      emptyLabel={t(needle ? 'drawer.noResults' : 'drawer.empty')}
      t={t} />}


    {settingsOpen && <SettingsPage
      config={config}
      onConfig={setConfig}
      onSave={(event) => void saveSettings(event)}
      onBack={() => setSettingsOpen(false)}
      t={t} />}
    {versionsTarget && <VersionsSheet
      title={t('versions.title')}
      subtitle={versionsTarget.gift.name}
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
      onVersions={() => { setVersionsTarget({ gift: manageTarget }); setManageTarget(undefined); setConfirmAction(undefined) }}
      onClose={() => { setManageTarget(undefined); setConfirmAction(undefined) }}
      t={t} />}

    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>
}
