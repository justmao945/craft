import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ImagePlus } from 'lucide-react'
import { Conversations } from './conversations'
import type { AppLayer } from '../agent/contracts'
import type { Conversation } from './conversations'
import { useBackGesture } from './backGesture'
import type { ActionEntry } from '../components/workViews'
import { BootScreen, StorageGate } from '../components/Startup'
import { Composer } from '../components/Composer'
import { ConversationView } from '../components/Conversation'
import { Drawer } from '../components/Drawer'
import { DevelopmentDrawer } from '../components/DevelopmentDrawer'
import { SquircleDefs } from '../components/AppIcon'
import { DEFAULT_WALLPAPER_CONFIG, WALLPAPER_KEY, WALLPAPERS, normalizeWallpaperConfig, wallpaperImage } from './wallpapers'
import type { WallpaperConfig } from './wallpapers'
import { WorkSessionPage } from '../components/WorkSessionPage'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, appState, appStatus, runnable, workingLabel } from './appPresentation'
import { refreshStoreWorks, workByStoreId } from '../catalog/store'
import { detectLanguage, followSystemLanguage, localeOf, translate } from '../shared/i18n'
import type { Language, MessageKey } from '../shared/i18n'
import { COMPACTION_PERCENT, DEEPSEEK_CONTEXT_WINDOW, appManifest, appSettings, foreground, appStore, preview, systemBars } from '../platform/native'
import { useVoice } from './useVoice'
import { useBootstrap } from './useBootstrap'
import { listenForSystemActions } from './systemActions'
import { useDrawerGesture } from './useDrawerGesture'
import { useEdgeBackGesture } from './useEdgeBackGesture'
import { INITIAL_SHELL, drawerSideOf, transitionShell } from './shellMachine'
import { trackMotion } from './trackMotion'
import { syncDesktopPreviewHost } from './useDesktopPreviewHost'
import type { ShellEvent, ShellState } from './shellMachine'
import type { AgentConfig, AppInfo } from '../shared/types'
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
  /** Points, drawers, the progress page and the native App preview, owned by one state machine. */
  const [shell, setShell] = useState<ShellState>(INITIAL_SHELL)
  const shellStateRef = useRef(shell)
  const desktopPreviewHostRef = useRef<HTMLDivElement>(null)
  const applyShellRef = useRef<(event: ShellEvent) => void>(() => {})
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
  const [openFolderId, setOpenFolderId] = useState<string>()
  /** The plus panel (image and camera actions) is on show above the composer. */
  const [plusOpen, setPlusOpen] = useState(false)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const showError = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)), [])

  /** Applies one shell transition and runs its native commands. The ref is the live state, so
   *  burst transitions (native events, back layers) never read stale React state. */
  const applyShell = useCallback((event: ShellEvent) => {
    const result = transitionShell(shellStateRef.current, event)
    shellStateRef.current = result.state
    setShell(result.state)
    for (const command of result.commands) {
      if (command.type === 'resume-preview') {
        // Native shows the App on the host rectangle the drag just revealed, not one from before.
        syncDesktopPreviewHost(desktopPreviewHostRef.current)
        void preview.resumePreview().catch(() => applyShellRef.current({ type: 'preview-lost' }))
      } else {
        void preview.hidePreview().catch(showError)
      }
    }
  }, [showError])
  useEffect(() => { applyShellRef.current = applyShell }, [applyShell])

  const drawerSide = drawerSideOf(shell)
  const drawerOpen = drawerSide === 'left'
  const tasksOpen = drawerSide === 'right'
  const anyDrawerOpen = drawerSide !== undefined
  const previewVisible = shell.preview === 'visible'
  const progressAppId = shell.progressAppId

  // Revealing either drawer drops the keyboard and the plus panel; the composer's text stays.
  // The native App follows its host rectangle only while an App is open or retained; a plain
  // drawer drag costs no layout.
  const syncPreviewHost = useCallback(() => {
    if (shellStateRef.current.preview !== 'closed') syncDesktopPreviewHost(desktopPreviewHostRef.current)
  }, [])
  const { shellRef, trackRef, leftDrawerRef, rightDrawerRef, touchHandlers } = useDrawerGesture({
    open: drawerSide,
    onReveal: () => {
      composerRef.current?.blur()
      setPlusOpen(false)
      setOpenFolderId(undefined)
    },
    onOpen: (side) => applyShell({ type: side === 'left' ? 'open-desktop' : 'open-tasks' }),
    onClose: () => applyShell({ type: 'close-drawer' }),
    onDrag: syncPreviewHost,
  })
  useEdgeBackGesture({
    shellRef,
    trackRef,
    leftDrawerRef,
    rightDrawerRef,
    stateRef: shellStateRef,
    applyShell,
    onDrag: syncPreviewHost,
  })
  /** Toggling `inert` repaints every tile of a pane, so it follows a column change only once the
   *  columns have stopped moving: no drag or settle begins with that raster work. */
  const [settledPane, setSettledPane] = useState(shell.pane)
  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    let live = true
    const settled = () => {
      if (!live || trackMotion.held) return
      const animations = track.getAnimations()
      if (animations.length === 0) setSettledPane(shellStateRef.current.pane)
      else for (const animation of animations) void animation.finished.catch(() => {}).then(settled)
    }
    track.addEventListener('craft:track-settled', settled)
    // A column can also change through a CSS transition (Back, the assistant opening an App),
    // which exists only after the first style pass following the commit.
    const frame = requestAnimationFrame(() => requestAnimationFrame(settled))
    return () => {
      live = false
      cancelAnimationFrame(frame)
      track.removeEventListener('craft:track-settled', settled)
    }
  }, [shell.pane, trackRef])

  const t = useCallback((key: MessageKey, vars: Record<string, string | number> = {}) => translate(language, key, vars), [language])
  const locale = localeOf(language)
  const { voice, speakingId, speechBusyId, toggleSpeech, startVoice, stopVoice } = useVoice({
    apiKey: config.apiKey, composerRef, setInput, setPlusOpen, notice: setNotice, showError, t,
  })

  const refreshApps = useCallback(async () => {
    setApps(await appStore.listApps())
  }, [])

  const [conversations] = useState(() => new Conversations())
  /** The work session on the progress page, and its App, while one is open. */
  const progressApp = progressAppId ? apps.find((app) => app.id === progressAppId) : undefined
  const progress = progressApp ? conversations.peek(progressApp.id) : undefined
  useEffect(() => {
    if (progressAppId !== undefined && !progressApp) applyShell({ type: 'close-progress' })
  }, [progressAppId, progressApp, applyShell])
  useSyncExternalStore(conversations.subscribe, () => anyDrawerOpen || progress ? conversations.revision : active?.revision ?? conversations.revision)
  // Agents keep working with the app in the background: a foreground service holds the process and
  // the CPU while any of them works, and lets go once all are idle. Its notification only says
  // Running; the result one, posted if work ends while the user is away, says whether a reply is ready.
  const working = useSyncExternalStore(conversations.subscribe, useCallback(() => conversations.working, [conversations]))
  useEffect(() => {
    const done = t(conversations.lastReplyReady ? 'notice.replyReady' : 'notice.workEnded')
    void foreground.setActive(working, working ? undefined : done).catch(() => {})
  }, [working, t, conversations])
  useEffect(() => {
    const listener = foreground.onStop(() => conversations.stopAll())
    return () => { void listener.then((handle) => handle.remove()) }
  }, [conversations])
  const { storageStatus, storageError, restored, forgetDraft, requestSharedStorage } = useBootstrap({
    input, conversations, setActive, setInput, setApps, setConfig, showError,
  })

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])
  useEffect(() => {
    // Both panes report their committed host rectangle: an App shown or retained by this commit
    // must not be placed with the geometry of the column it just left.
    const visible = () => {
      flushSync(() => applyShell({ type: 'preview-visible' }))
      syncDesktopPreviewHost(desktopPreviewHostRef.current)
    }
    const toChat = () => {
      flushSync(() => applyShell({ type: 'preview-hidden' }))
      syncDesktopPreviewHost(desktopPreviewHostRef.current)
    }
    const closed = (event: Event) => {
      const reveal = (event as CustomEvent<{ reveal?: unknown } | undefined>).detail?.reveal
      flushSync(() => applyShell({ type: 'preview-closed', reveal: reveal === 'chat' || reveal === 'desktop' ? reveal : undefined }))
    }
    // Native-originated drags still pass through the same state machine. The chat column was
    // off-screen until now, so its tiles rasterize only from this commit: native motion, which
    // reveals it, waits for two animation frames. Cancellation switches the CSS track back without
    // animation and synchronizes the App host before native clears offsets.
    const dragStart = () => {
      trackMotion.stop()
      flushSync(() => applyShell({ type: 'preview-drag-start' }))
      requestAnimationFrame(() => requestAnimationFrame(() => window.CraftDesktopPreview?.dragReady()))
    }
    const dragCancel = () => {
      flushSync(() => applyShell({ type: 'preview-drag-cancel' }))
      syncDesktopPreviewHost(desktopPreviewHostRef.current)
    }
    const dragEnd = () => applyShell({ type: 'preview-drag-end' })
    window.addEventListener('craft:preview-open', visible)
    window.addEventListener('craft:preview-resume', visible)
    window.addEventListener('craft:preview-hidden', toChat)
    window.addEventListener('craft:preview-close', closed)
    window.addEventListener('craft:preview-drag-start', dragStart)
    window.addEventListener('craft:preview-drag-cancel', dragCancel)
    window.addEventListener('craft:preview-drag-end', dragEnd)
    return () => {
      window.removeEventListener('craft:preview-open', visible)
      window.removeEventListener('craft:preview-resume', visible)
      window.removeEventListener('craft:preview-hidden', toChat)
      window.removeEventListener('craft:preview-close', closed)
      window.removeEventListener('craft:preview-drag-start', dragStart)
      window.removeEventListener('craft:preview-drag-cancel', dragCancel)
      window.removeEventListener('craft:preview-drag-end', dragEnd)
    }
  }, [applyShell, trackRef])
  useEffect(() => {
    const paneWallpaper = previewVisible || progress ? undefined
      : drawerOpen ? wallpaper.desktop : tasksOpen ? wallpaper.tasks : undefined
    const lightIcons = paneWallpaper ? WALLPAPERS.find((entry) => entry.id === paneWallpaper)?.dark ?? false : null
    void systemBars.setLightIcons({ value: lightIcons }).catch(() => {})
  }, [previewVisible, progress, drawerOpen, tasksOpen, wallpaper.desktop, wallpaper.tasks])

  // Plans are durable even when their sessions are not running. Load them only when the
  // development drawer is used, not during every cold start.
  useEffect(() => {
    if (!tasksOpen) return
    for (const app of apps) {
      if (!app.system && appState(app) !== 'published') {
        void conversations.forApp(app).load().catch(showError)
      }
    }
  }, [tasksOpen, apps, conversations, showError])

  // The App Store catalog is bundled; load it once so installed rows can show names and versions.
  useEffect(() => { void refreshStoreWorks().catch(() => {}) }, [])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!anyDrawerOpen && !plusOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      applyShell({ type: progressAppId !== undefined ? 'close-progress' : 'close-drawer' })
      setOpenFolderId(undefined)
      setPlusOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [anyDrawerOpen, plusOpen, progressAppId, applyShell])

  const { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest } = useConversationScroll({
    active, input, composerRef, settingsOpen: shell.pane !== 'chat',
  })

  // System back gesture: the overlay on top closes first, then a pending confirmation; from the
  // assistant the app leaves the foreground.
  useBackGesture(anyDrawerOpen, () => applyShell({ type: progress !== undefined ? 'close-progress' : 'close-drawer' }))
  useBackGesture(drawerOpen && openFolderId !== undefined, () => setOpenFolderId(undefined))
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(plusOpen, () => setPlusOpen(false))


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
      if (target.storeId) {
        const work = (await refreshStoreWorks()).find((candidate) => candidate.id === target?.storeId)
        if (!work) throw new Error(`Missing bundled App Store work: ${target.storeId}`)
        const bundle = await work.load()
        target = await appStore.restoreStoreWorkspace(target.id, bundle.files, t('store.snapshotMessage'))
      } else {
        // The registry, plan and model context can outlive an interrupted first workspace write.
        // Recreate only its manifest; the development agent writes the remaining source files.
        await appStore.writeFile(target.id, 'app.json', appManifest(target))
        target = { ...target, hasWorkspace: true }
      }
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
    if (app.system) throw new Error(t('notice.systemApp'))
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

  /** Opens one of the App's builds, the newest by default. */
  const runApp = (app: AppInfo, environment: 'release' | 'draft' = app.releaseSnapshotId ? 'release' : 'draft') => {
    if (environment === 'release' ? !app.releaseSnapshotId : !app.hasDraft) return Promise.resolve()
    return (environment === 'release' ? preview.openRelease(app.id, app.name) : preview.openDraft(app.id, app.name)).catch(showError)
  }

  useEffect(() => listenForSystemActions({ setConfig, setWallpaper, refreshApps, showError }), [refreshApps, showError])
  const busy = active?.busy ?? false
  const composerPlaceholder = t('composer.generalPlaceholder')
  const isHome = !!active?.isGeneral
  const needle = drawerQuery.trim().toLocaleLowerCase(locale)
  // The home screen is only for runnable releases. Drafts and unfinished projects live on the right.
  const drawerApps = apps.filter((app) => !!app.releaseSnapshotId).sort(byDate)
  const developmentApps = apps.filter((app) => {
    const live = conversations.peek(app.id)
    return !app.system && (appState(app) !== 'published' || live?.busy || live?.queued)
  }).sort((a, b) => {
    const aLive = conversations.peek(a.id)
    const bLive = conversations.peek(b.id)
    return Number(!!(bLive?.busy || bLive?.queued)) - Number(!!(aLive?.busy || aLive?.queued)) || byDate(a, b)
  })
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
    applyShell({ type: 'open-progress', appId: app.id })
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
    data-pane={shell.pane}
    data-preview-drag={shell.previewDragging ? 'chat' : undefined}
    data-wallpaper={wallpaper.unified ? 'unified' : 'independent'}
    style={{
      '--wallpaper-desktop': wallpaperImage(wallpaper.desktop),
      '--wallpaper-chat': wallpaperImage(wallpaper.chat),
      '--wallpaper-tasks': wallpaperImage(wallpaper.tasks),
    } as CSSProperties} {...touchHandlers}>
    <SquircleDefs />
    {active && <div ref={trackRef} className="shell-track">
    <main className="screen craft-screen" inert={settledPane !== 'chat'}>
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
    <Drawer drawerRef={leftDrawerRef} previewHostRef={desktopPreviewHostRef} previewOpen={previewVisible}
      inert={settledPane !== 'desktop'} query={drawerQuery}
      openFolderId={drawerOpen ? openFolderId : undefined} onOpenFolder={setOpenFolderId}
      onUninstall={async (id) => {
        const app = apps.find((candidate) => candidate.id === id)
        if (!app || app.system) return
        try { await removeApp(app, 'uninstall') } catch (error) { showError(error); throw error }
      }}
      rows={drawerApps.map((app) => {
        const { Icon, tone } = appearanceOf(app, apps)
        const live = conversations.peek(app.id)
        const work = app.storeId ? workByStoreId.get(app.storeId) : undefined
        return { id: app.id, icon: Icon, tone, name: app.name, system: app.system, status: appStatus(app, t, locale), working: live && workingLabel(live, t),
          version: app.system ? '—' : work?.releases[0]?.version ?? app.releaseSnapshotId?.slice(0, 8), source: app.system ? 'Craft' : app.storeId ? t('store.title') : 'Craft',
          onOpen: () => { void runApp(app, 'release') } }
      })}
      onQuery={setDrawerQuery}
      emptyLabel={t(needle ? 'drawer.noResults' : 'drawer.empty')}
      t={t} />
    <DevelopmentDrawer drawerRef={rightDrawerRef} inert={settledPane !== 'tasks'}
      rows={developmentApps.map((app) => {
        const { Icon, tone } = appearanceOf(app, apps)
        const live = conversations.peek(app.id)
        return { id: app.id, icon: Icon, tone, name: app.name, status: appStatus(app, t, locale),
          working: live && workingLabel(live, t), todos: live?.todos ?? [] }
      })}
      onOpen={(id) => {
        const app = apps.find((candidate) => candidate.id === id)
        if (app) openProgress(app)
      }}
      session={progress && progressApp ? <WorkSessionPage conversation={progress} app={progressApp} locale={locale}
        waitingConfirmation={active?.confirmation !== undefined} onBack={() => applyShell({ type: 'close-progress' })}
        onRun={runnable(progressApp) ? () => void runApp(progressApp) : undefined} t={t} /> : undefined}
      t={t} />
    </div>}


    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>
}
