import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ImagePlus } from 'lucide-react'
import { Conversations } from './conversations'
import type { AppLayer } from './agent/contracts'
import type { Conversation } from './conversations'
import { useBackGesture } from './components/backGesture'
import type { ActionEntry } from './components/workViews'
import { BootScreen, StorageGate } from './components/Startup'
import { Composer } from './components/Composer'
import { ConversationView } from './components/Conversation'
import { Drawer } from './components/Drawer'
import { DevelopmentDrawer } from './components/DevelopmentDrawer'
import { ModelSettingsPage } from './components/ModelSettingsPage'
import { SettingsPage } from './components/SettingsPage'
import { WallpaperPage } from './components/WallpaperPage'
import { SquircleDefs } from './components/AppIcon'
import { DEFAULT_WALLPAPER_CONFIG, WALLPAPER_KEY, WALLPAPERS, normalizeWallpaperConfig, wallpaperImage } from './wallpapers'
import type { WallpaperConfig } from './wallpapers'
import { WorkSessionPage } from './components/WorkSessionPage'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, appState, appStatus, runnable, statusText, workingLabel } from './appPresentation'
import { installStoreWork, refreshStoreWorks, workByStoreId } from './store'
import type { StoreWork } from './store'
import { detectLanguage, followSystemLanguage, localeOf, translate } from './i18n'
import type { Language, MessageKey } from './i18n'
import { COMPACTION_PERCENT, DEEPSEEK_CONTEXT_WINDOW, appSettings, foreground, appStore, preview, systemBars } from './native'
import { useVoice } from './useVoice'
import { useBootstrap } from './useBootstrap'
import { useDrawerGesture } from './useDrawerGesture'
import type { AgentConfig, AppInfo } from './types'
import './styles.css'

/** What a removal takes away: the installed release, the development project, or the whole App. */
type RemovalScope = AppLayer | 'all'

export default function App() {
  const [apps, setApps] = useState<AppInfo[]>([])
  const [notice, setNotice] = useState('')
  const [language, setLanguage] = useState<Language>(detectLanguage)
  /** The open conversation. Leaving its screen does not stop its agent. */
  const [active, setActive] = useState<Conversation>()
  const [input, setInput] = useState('')
  /** The App whose development progress page is open; the page replaces the chat and the drawer. */
  const [progressAppId, setProgressAppId] = useState<string>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<'root' | 'model' | 'wallpaper'>('root')
  const [config, setConfig] = useState<AgentConfig>({ apiKey: '', baseUrl: '', model: '', reasoningEffort: 'high', contextWindow: DEEPSEEK_CONTEXT_WINDOW, compactionPercent: COMPACTION_PERCENT })
  const [drawerQuery, setDrawerQuery] = useState('')
  /** Wallpaper of each pane; shared by default, persisted as small JSON in app settings. */
  const [wallpaper, setWallpaper] = useState<WallpaperConfig>(DEFAULT_WALLPAPER_CONFIG)
  useEffect(() => {
    let live = true
    void appSettings.get<unknown>(WALLPAPER_KEY, null).then((saved) => {
      if (live) setWallpaper(normalizeWallpaperConfig(saved))
    }, () => {})
    return () => { live = false }
  }, [])
  const applyWallpaper = useCallback((next: WallpaperConfig) => {
    setWallpaper(next)
    void appSettings.set(WALLPAPER_KEY, next).catch(() => {})
  }, [])
  const [openFolderId, setOpenFolderId] = useState<string>()
  const [storeOpen, setStoreOpen] = useState(false)
  const [previewVisible, setPreviewVisible] = useState(false)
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
    setOpenFolderId(undefined)
    setStoreOpen(false)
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

  const refreshApps = useCallback(async () => {
    setApps(await appStore.listApps())
  }, [])

  const [conversations] = useState(() => new Conversations())
  /** The work session on the progress page, and its App, while one is open. */
  const progress = progressAppId ? conversations.peek(progressAppId) : undefined
  const progressApp = progressAppId ? apps.find((app) => app.id === progressAppId) : undefined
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
    input, conversations, setActive, setInput, setApps, setConfig, showError,
  })

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])
  useEffect(() => {
    const showDrawer = () => { setDrawerSide('left'); setPreviewVisible(true) }
    const hidePreview = () => setPreviewVisible(false)
    window.addEventListener('craft:preview-open', showDrawer)
    window.addEventListener('craft:preview-close', hidePreview)
    return () => {
      window.removeEventListener('craft:preview-open', showDrawer)
      window.removeEventListener('craft:preview-close', hidePreview)
    }
  }, [setDrawerSide])
  useEffect(() => {
    const paneWallpaper = previewVisible || settingsOpen || progress ? undefined
      : drawerOpen && !storeOpen ? wallpaper.desktop : tasksOpen ? wallpaper.tasks : undefined
    const lightIcons = paneWallpaper ? WALLPAPERS.find((entry) => entry.id === paneWallpaper)?.dark ?? false : null
    void systemBars.setLightIcons({ value: lightIcons }).catch(() => {})
  }, [previewVisible, settingsOpen, progress, drawerOpen, tasksOpen, storeOpen, wallpaper.desktop, wallpaper.tasks])

  // Plans are durable even when their sessions are not running. Load them only when the
  // development drawer is used, not during every cold start.
  useEffect(() => {
    if (!tasksOpen) return
    for (const app of apps) {
      if (app.hasWorkspace && appState(app) !== 'published') {
        void conversations.forApp(app).load().catch(showError)
      }
    }
  }, [tasksOpen, apps, conversations, showError])

  // Render immediately, then refresh the shared source clone and catalog in the background.
  const [storeApps, setStoreApps] = useState<StoreWork[]>([])
  const [storeState, setStoreState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [installingStoreId, setInstallingStoreId] = useState<string>()
  const loadStoreApps = useCallback(async () => {
    try {
      setStoreApps(await refreshStoreWorks())
      setStoreState('ready')
    } catch {
      setStoreState('error')
    }
  }, [setStoreApps, setStoreState])
  useEffect(() => {
    let cancelled = false
    void refreshStoreWorks(true).then((loaded) => {
      if (cancelled) return
      setStoreApps(loaded)
      setStoreState('ready')
    }, () => {
      if (!cancelled) setStoreState('error')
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
      setOpenFolderId(undefined)
      setStoreOpen(false)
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
  useBackGesture(drawerOpen && openFolderId !== undefined, () => setOpenFolderId(undefined))
  useBackGesture(drawerOpen && storeOpen, () => setStoreOpen(false))
  useBackGesture(settingsOpen, () => {
    if (settingsSection === 'root') setSettingsOpen(false)
    else setSettingsSection('root')
  })
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(plusOpen, () => setPlusOpen(false))
  useBackGesture(progress !== undefined, () => setProgressAppId(undefined))


  /** Persistent App mailbox: post returns immediately; completion reports arrive through Conversations. */
  const work = useCallback(async (action: 'start' | 'send' | 'status' | 'stop', brief?: string, app?: AppInfo) => {
    if (action !== 'start' && !app) throw new Error('Name the App work session')
    if (action === 'status' || action === 'stop') {
      const target = app as AppInfo
      const conversation = conversations.forApp(target)
      await conversation.load()
      if (action === 'stop') {
        conversation.stop()
        return { status: 'stopped' as const, appId: target.id, app: target.name, queued: 0 }
      }
      return {
        status: conversation.busy ? 'running' as const : conversation.queued ? 'queued' as const : 'idle' as const,
        appId: target.id, app: target.name, queued: conversation.queued,
        todos: conversation.todos,
        report: conversation.messages.slice().reverse().find((message) => message.role === 'assistant')?.text,
      }
    }
    let target = app
    if (target && !target.hasWorkspace) {
      target = await appStore.restoreStoreWorkspace(target.id, t('store.snapshotMessage'))
      await refreshApps()
    }
    const conversation = target ? conversations.forApp(target) : conversations.fresh()
    await conversation.load()
    const result = conversation.post(brief as string)
    if (target && action === 'start') conversations.general().showWork(target)
    return { ...result, appId: target?.id, app: target?.name }
  }, [conversations, refreshApps, t])

  /**
   * Removes one layer of an App, or both: the installed release (`uninstall`), the development
   * project (`project`), or the whole App (`all`, the App Store uninstall). An App left with
   * neither layer disappears from the registry; its session traces go with it. Rejects while the
   * App's own conversation is still working, so the assistant's manage tools report that too.
   */
  const removeApp = useCallback(async (app: AppInfo, scope: RemovalScope) => {
    const session = conversations.peek(app.id)
    if (session?.busy || session?.queued) throw new Error(t('notice.stopFirst'))
    await preview.closePreview()
    if (scope !== 'project' && (app.releaseSnapshotId || !app.hasWorkspace)) await appStore.uninstallApp(app.id)
    if (scope !== 'uninstall' && app.hasWorkspace) await appStore.deleteWorkspace(app.id)
    const workspace = scope === 'uninstall' && app.hasWorkspace
    if (!workspace) {
      conversations.remove(app.id)
      forgetDraft(app.id)
    }
    await refreshApps()
    setNotice(t(scope === 'project' ? 'notice.projectDeleted' : 'notice.uninstalled', { name: app.name }))
  }, [conversations, refreshApps, forgetDraft, t])

  // Agents report to the app through the store; the report targets are wired once mounted.
  useEffect(() => {
    conversations.connect({ appsChanged: refreshApps, work, manageApp: removeApp })
  }, [conversations, refreshApps, work, removeApp])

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
    await appStore.setAgentConfig(config)
    setSettingsOpen(false)
    setNotice(t('notice.configSaved'))
  }

  /** Compiles and installs a repository work, then moves it into the installed App list. */
  const installFromStore = async (work: StoreWork) => {
    if (installingStoreId) return
    setInstallingStoreId(work.id)
    try {
      const app = await installStoreWork(work)
      await refreshApps()
      setNotice(t('notice.installed', { name: app.name }))
    } catch (error) {
      showError(error)
    } finally {
      setInstallingStoreId(undefined)
    }
  }

  /** Opens one of the App's builds, the newest by default. */
  const runApp = (app: AppInfo, environment: 'release' | 'draft' = app.releaseSnapshotId ? 'release' : 'draft') => {
    if (environment === 'release' ? !app.releaseSnapshotId : !app.hasDraft) return Promise.resolve()
    return (environment === 'release' ? preview.openRelease(app.id, app.name) : preview.openDraft(app.id, app.name)).catch(showError)
  }

  const busy = active?.busy ?? false
  const composerPlaceholder = t('composer.generalPlaceholder')
  const isHome = !!active?.isGeneral
  const needle = drawerQuery.trim().toLocaleLowerCase(locale)
  // The home screen is only for runnable releases. Drafts and unfinished projects live on the right.
  const drawerApps = apps.filter((app) => !!app.releaseSnapshotId).sort(byDate)
  const developmentApps = apps.filter((app) => {
    const live = conversations.peek(app.id)
    return app.hasWorkspace && (appState(app) !== 'published' || live?.busy || live?.queued)
  }).sort((a, b) => {
    const aLive = conversations.peek(a.id)
    const bLive = conversations.peek(b.id)
    return Number(!!(bLive?.busy || bLive?.queued)) - Number(!!(aLive?.busy || aLive?.queued)) || byDate(a, b)
  })
  const repositoryWorks = storeApps.filter((work) =>
    !needle || work.name[language].toLocaleLowerCase(locale).includes(needle))
  // What the text being typed would open: own Apps by name. Matched here, without the model;
  // the message goes out only when nothing fits.
  const typed = isHome && input.trim().length <= 12 ? input.trim().toLocaleLowerCase(locale) : ''
  const quickMatches = typed
    ? apps.filter((app) => runnable(app) && app.name.toLocaleLowerCase(locale).includes(typed)).sort(byDate)
      .map((app) => ({ key: app.id, ...appearanceOf(app, apps), name: app.name, hint: t('match.open'), run: () => void runApp(app) })).slice(0, 4)
    : []
  /** Opens an App's development progress: its task plan, its live state and the steps of its runs. */
  const openProgress = (app: AppInfo) => {
    setPlusOpen(false)
    void conversations.forApp(app).load().catch(showError)
    setProgressAppId(app.id)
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
    data-right-drawer={drawerDragging === 'right' ? 'dragging' : tasksOpen ? 'open' : 'closed'}
    data-wallpaper={wallpaper.unified ? 'unified' : 'independent'}
    style={{
      '--wallpaper-desktop': wallpaperImage(wallpaper.desktop),
      '--wallpaper-chat': wallpaperImage(wallpaper.chat),
      '--wallpaper-tasks': wallpaperImage(wallpaper.tasks),
    } as CSSProperties} {...touchHandlers}>
    <SquircleDefs />
    {!settingsOpen && active && !progress && <>
    <main className="screen craft-screen" inert={anyDrawerOpen}>
      <ConversationView active={active} apps={apps} locale={locale}
        speakingId={speakingId} speechBusyId={speechBusyId} onToggleSpeech={(id, text) => void toggleSpeech(id, text)}
        onRunApp={(app) => void runApp(app)} onSuggestion={startSuggestion}
        sessionOf={(id) => conversations.peek(id)} onAppProgress={openProgress}
        atBottom={atBottom} onScrollToLatest={scrollToLatest} conversationRef={conversationRef} onScroll={onConversationScroll} t={t} />

      <Composer input={input} onInput={setInput} onSend={send} busy={busy} onStop={stopAgent}
        placeholder={composerPlaceholder}
        tips={[t('composer.tip.drawer'), t('composer.tip.create'), t('composer.tip.store'), t('composer.tip.voice'), t('composer.tip.image')]} plusOpen={plusOpen} onPlusOpen={setPlusOpen}
        voice={voice} onVoice={() => { if (voice === 'recording') void stopVoice(); else void startVoice() }}
        pendingImage={pendingImage} onPickImage={pickImage} onRemoveImage={() => setPendingImage(undefined)}
        matches={quickMatches} plusEntries={plusEntries}
        contextPercent={contextPercent} composerRef={composerRef} imageInputRef={imageInputRef} t={t} />
    </main>
    <Drawer drawerRef={leftDrawerRef} inert={(!drawerOpen && drawerDragging !== 'left') || settingsOpen || progress !== undefined}
      query={drawerQuery} onOpenSettings={() => { setOpenFolderId(undefined); setStoreOpen(false); setSettingsSection('root'); setSettingsOpen(true) }}
      storeOpen={drawerOpen && storeOpen} onOpenStore={() => { setOpenFolderId(undefined); setStoreOpen(true) }} onCloseStore={() => setStoreOpen(false)}
      openFolderId={drawerOpen ? openFolderId : undefined} onOpenFolder={setOpenFolderId}
      onUninstall={async (id) => {
        const app = apps.find((candidate) => candidate.id === id)
        if (!app) return
        try { await removeApp(app, 'uninstall') } catch (error) { showError(error); throw error }
      }}
      rows={drawerApps.map((app) => {
        const { Icon, tone } = appearanceOf(app, apps)
        const live = conversations.peek(app.id)
        const work = app.storeId ? workByStoreId.get(app.storeId) : undefined
        return { id: app.id, icon: Icon, tone, name: app.name, status: appStatus(app, t, locale), working: live && workingLabel(live, t),
          version: work?.releases[0]?.version ?? app.releaseSnapshotId?.slice(0, 8), source: app.storeId ? t('store.title') : 'Craft',
          onOpen: () => { void runApp(app, 'release') } }
      })}
      onQuery={setDrawerQuery}
      repositoryState={storeState}
      repositoryRows={repositoryWorks.map((work) => {
        const installed = apps.find((app) => app.storeId === work.id && app.releaseSnapshotId)
        return {
          id: work.id, icon: work.icon, tone: work.tone, name: work.name[language], description: work.description[language],
          author: work.author, version: work.releases[0]?.version ?? '—',
          installed: !!installed, installing: !installed && installingStoreId === work.id, disabled: installingStoreId !== undefined,
          onSelect: () => { if (installed) void runApp(installed); else void installFromStore(work) },
        }
      })}
      onRetryRepository={() => { setStoreState('loading'); void loadStoreApps() }}
      emptyLabel={t(needle ? 'drawer.noResults' : 'drawer.empty')}
      t={t} />
    <DevelopmentDrawer drawerRef={rightDrawerRef} inert={(!tasksOpen && drawerDragging !== 'right') || settingsOpen || progress !== undefined}
      rows={developmentApps.map((app) => {
        const { Icon, tone } = appearanceOf(app, apps)
        const live = conversations.peek(app.id)
        return { id: app.id, icon: Icon, tone, name: app.name, status: appStatus(app, t, locale),
          working: live && workingLabel(live, t), todos: live?.todos ?? [] }
      })}
      onOpen={(id) => {
        const app = apps.find((candidate) => candidate.id === id)
        if (app) openProgress(app)
      }} t={t} />
    </>}
    {!settingsOpen && progress && progressApp && <WorkSessionPage conversation={progress} app={progressApp} locale={locale}
      waitingConfirmation={active?.confirmation !== undefined} onBack={() => setProgressAppId(undefined)}
      onRun={runnable(progressApp) ? () => void runApp(progressApp) : undefined} t={t} />}


    {settingsOpen && settingsSection === 'root' && <SettingsPage
      modelLabel={config.model}
      wallpaperLabel={t(wallpaper.unified ? 'wallpaper.sharedStatus' : 'wallpaper.perPaneStatus')}
      onOpenModel={() => setSettingsSection('model')}
      onOpenWallpaper={() => setSettingsSection('wallpaper')}
      onBack={() => setSettingsOpen(false)}
      t={t} />}
    {settingsOpen && settingsSection === 'wallpaper' && <WallpaperPage
      config={wallpaper} onChange={applyWallpaper} language={language}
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
