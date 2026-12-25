import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ImagePlus, Mic } from 'lucide-react'
import { Conversations, NEW_APP_KEY } from './conversations'
import type { AppLayer } from '../agent/contracts'
import type { Conversation } from './conversations'
import { useBackGesture } from './backGesture'
import type { ActionEntry } from '../components/workViews'
import { BootScreen, StorageGate } from '../components/Startup'
import { Composer } from '../components/Composer'
import type { ComposerPanel, PlusAppEntry } from '../components/Composer'
import { ConversationView } from '../components/Conversation'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, runnable } from './appPresentation'
import { detectLanguage, followSystemLanguage, localeOf, translate } from '../shared/i18n'
import type { Language, MessageKey } from '../shared/i18n'
import { agentDefinitionsFeed, appManifest, foreground, appStore, launch, preview } from '../platform/native'
import { DEFAULT_COMPACTION_PERCENT, modelInfo, normalizeModelSettings, providerInfo, resolveAgentConfig } from '../shared/providers'
import { useVoice } from './useVoice'
import { useBootstrap } from './useBootstrap'
import { useRecentApps } from './useRecentApps'
import { useChatWallpaper } from './useChatWallpaper'
import { useDevelopmentFeed } from './useDevelopmentFeed'
import { listenForSystemActions } from './systemActions'
import { agentDefinitionsSnapshot } from '../agent/agentDefinitions'
import { compactWorkStatus } from '../agent/toolOutput'
import { developmentFingerprint, summarizeDevelopment } from './developmentProgress'
import type { DevelopmentInput } from './developmentProgress'
import type { AgentConfig, AppInfo } from '../shared/types'
import './styles.css'

const INITIAL_CONFIG: AgentConfig = resolveAgentConfig(normalizeModelSettings({}), 'chat')

/** Real-time development plans for every user App plus a newly starting App that has no id yet. */
function collectDevelopment(apps: AppInfo[], conversations: Conversations, newAppName: string, newAppInitial: string): DevelopmentInput[] {
  const items: DevelopmentInput[] = []
  for (const app of apps) {
    if (app.system) continue
    const live = conversations.peek(app.id)
    const todos = live?.todos ?? []
    const busy = live?.busy ?? false
    const queued = live?.queued ?? 0
    const waiting = live?.waitingForConfirmation ?? false
    if (!todos.length && !busy && !queued && !waiting) continue
    const { Icon, tone } = appearanceOf(app, apps)
    const icon = typeof Icon === 'object' || typeof Icon === 'string' ? Icon : app.name.trim().slice(0, 1).toUpperCase() || '?'
    items.push({ id: app.id, name: app.name, icon, tone, todos, busy, queued, waiting })
  }
  const fresh = conversations.peek(NEW_APP_KEY)
  if (fresh) {
    const todos = fresh.todos
    const busy = fresh.busy
    const queued = fresh.queued
    const waiting = fresh.waitingForConfirmation
    if (todos.length || busy || queued || waiting) {
      items.push({ id: NEW_APP_KEY, name: newAppName, icon: newAppInitial, tone: 'accent', todos, busy, queued, waiting })
    }
  }
  return items
}

export default function App() {
  const [apps, setApps] = useState<AppInfo[]>([])
  const [notice, setNotice] = useState('')
  const [language, setLanguage] = useState<Language>(detectLanguage)
  /** The open conversation. Leaving its screen does not stop its agent. */
  const [active, setActive] = useState<Conversation>()
  const [input, setInput] = useState('')
  const [config, setConfig] = useState<AgentConfig>(INITIAL_CONFIG)
  /** The visible composer panel: Plus tools (photo, camera, voice), Apps or development progress. */
  const [panel, setPanel] = useState<ComposerPanel>(null)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const showError = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)), [])

  const t = useCallback((key: MessageKey, vars: Record<string, string | number> = {}) => translate(language, key, vars), [language])
  const locale = localeOf(language)
  const provider = providerInfo(config.provider)
  const speechSupported = provider.capabilities.speech
  const { voice, speakingId, speechBusyId, toggleSpeech, startVoice, stopVoice } = useVoice({
    config, composerRef, setInput, closePanel: () => setPanel(null), notice: setNotice, showError, t,
  })

  const refreshApps = useCallback(async () => {
    setApps(await appStore.listApps())
  }, [])

  const [conversations] = useState(() => new Conversations())
  useSyncExternalStore(conversations.subscribe, () => active?.revision ?? conversations.revision)
  // Agents keep working with the app in the background: a foreground service holds the process and
  // the CPU while any of them works, and lets go once all are idle. Its notification only says
  // Running; the result one, posted if work ends while the user is away, says whether a reply is ready.
  const working = useSyncExternalStore(conversations.subscribe, useCallback(() => conversations.working, [conversations]))
  // Re-render only when a plan's progress or live state changes, not on every model delta.
  useSyncExternalStore(conversations.subscribe, useCallback(
    () => developmentFingerprint(summarizeDevelopment(collectDevelopment(apps, conversations, '', ''))),
    [apps, conversations],
  ))
  const development = summarizeDevelopment(collectDevelopment(apps, conversations, t('development.newApp'), t('development.newAppInitial')))
  const developmentAppearance = (app: AppInfo): { progress?: number; active?: boolean } =>
    app.id === 'development' && (development.total > 0 || development.active)
      ? { progress: development.percent, active: development.active }
      : {}
  useEffect(() => {
    const done = t(conversations.lastReplyReady ? 'notice.replyReady' : 'notice.workEnded')
    void foreground.setActive(working, working ? undefined : done).catch(() => {})
  }, [working, t, conversations])
  // The Settings system App reads these through its manifest-gated native capability; no App
  // receives them directly, and no secrets or stored configuration enter the snapshot.
  useEffect(() => {
    void agentDefinitionsFeed.publish(agentDefinitionsSnapshot()).catch((error) => {
      console.error('Could not publish agent definitions', error)
    })
  }, [])
  useEffect(() => {
    const listener = foreground.onStop(() => conversations.stopAll())
    return () => { void listener.then((handle) => handle.remove()) }
  }, [conversations])
  const { storageStatus, storageError, restored, forgetDraft, requestSharedStorage } = useBootstrap({
    input, conversations, setActive, setInput, setApps, setConfig, showError,
  })
  const { recentAppIds, rememberRecentApp } = useRecentApps(showError, storageStatus?.granted === true)
  const { wallpaper, setWallpaper, ready: wallpaperReady } = useChatWallpaper(storageStatus?.granted === true, showError)
  const loadDevelopment = useDevelopmentFeed({ apps, conversations, t, enabled: storageStatus?.granted === true, showError })

  useEffect(() => followSystemLanguage(() => setLanguage(detectLanguage())), [])
  useEffect(() => { document.title = t('brand') }, [t])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanel(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [])

  const { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest } = useConversationScroll({
    active, input, composerRef,
  })

  // Overlays consume Back before the system leaves the chat.
  useBackGesture(active?.confirmation !== undefined, () => active?.resolveConfirmation(false))
  useBackGesture(panel !== null, () => setPanel(null))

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
      return compactWorkStatus({
        status: conversation.busy ? 'running' as const : conversation.queued ? 'queued' as const : 'idle' as const,
        appId: target.id, app: target.name, queued: conversation.queued,
        todos: conversation.todos,
        report: conversation.lastReport || conversation.messages.slice().reverse().find((message) => message.role === 'assistant')?.text,
      })
    }
    let target = app
    if (target && !target.hasWorkspace) {
      if (target.system) throw new Error(t('notice.noSources'))
      // The registry, plan and model context can outlive an interrupted first workspace write.
      // Recreate only its manifest; the development agent writes the remaining source files.
      await appStore.writeFile(target.id, 'app.json', appManifest(target))
      target = { ...target, hasWorkspace: true }
      await refreshApps()
    }
    const conversation = target ? conversations.forApp(target) : conversations.fresh()
    await conversation.load()
    const result = conversation.post(brief as string)
    if (target && action === 'start') conversations.general().showWork(target)
    return { ...result, appId: target?.id, app: target?.name }
  }, [conversations, refreshApps, t])

  /** Removes the installed release or development project after assistant confirmation. */
  const removeApp = useCallback(async (app: AppInfo, scope: AppLayer) => {
    if (app.system) throw new Error(t('notice.systemApp'))
    const session = conversations.peek(app.id)
    if (session?.busy || session?.queued) throw new Error(t('notice.stopFirst'))
    await preview.closePreview()
    if (scope === 'uninstall' && (app.releaseSnapshotId || !app.hasWorkspace)) await appStore.uninstallApp(app.id)
    if (scope === 'project' && app.hasWorkspace) await appStore.deleteWorkspace(app.id)
    const workspace = scope === 'uninstall' && app.hasWorkspace
    if (!workspace) {
      conversations.remove(app.id)
      forgetDraft(app.id)
    }
    await refreshApps()
    setNotice(t(scope === 'project' ? 'notice.projectDeleted' : 'notice.uninstalled', { name: app.name }))
  }, [conversations, refreshApps, forgetDraft, t])

  // Agents report to the app through host callbacks; the report targets are wired once mounted.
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

  /** Loads development plans before opening its App; all other Apps open their newest build. */
  const runApp = useCallback(async (app: AppInfo, environment: 'release' | 'draft' = app.releaseSnapshotId ? 'release' : 'draft', taskId?: string): Promise<void> => {
    if (environment === 'release' ? !app.releaseSnapshotId : !app.hasDraft) return
    try {
      if (app.id === 'development') await loadDevelopment()
      await (environment === 'release' ? preview.openRelease(app.id, app.name, false, taskId) : preview.openDraft(app.id, app.name, false, taskId))
      rememberRecentApp(app.id)
    } catch (error) {
      showError(error)
    } finally {
      // Native resolves once the App covers the chat, so the panel it was launched from is only closed
      // then, under cover, and never blinks out ahead of it.
      setPanel(null)
    }
  }, [loadDevelopment, rememberRecentApp, showError])

  useEffect(() => listenForSystemActions({ setConfig, setWallpaper }), [setConfig, setWallpaper])
  const busy = active?.busy ?? false
  const composerPlaceholder = t('composer.generalPlaceholder')
  const isHome = !!active?.isGeneral
  // Only releases are launchable here; drafts and unfinished projects appear in the Development App.
  const installedApps = apps.filter((app) => !!app.releaseSnapshotId).sort(byDate)
  // What the text being typed would open: own Apps by name. Matched here, without the model;
  // the message goes out only when nothing fits.
  const typed = isHome && input.trim().length <= 12 ? input.trim().toLocaleLowerCase(locale) : ''
  const quickMatches = typed
    ? apps.filter((app) => runnable(app) && app.name.toLocaleLowerCase(locale).includes(typed)).sort(byDate)
      .map((app) => ({ key: app.id, ...appearanceOf(app, apps), ...developmentAppearance(app), name: app.name, hint: t('match.open'), run: () => void runApp(app) })).slice(0, 4)
    : []
  /** Work cards and progress rows open the standalone Development App on that task's detail. */
  const openDevelopmentTask = (taskId?: string) => {
    const development = apps.find((candidate) => candidate.id === 'development')
    if (!development) return
    const known = taskId !== undefined && apps.some((app) => app.id === taskId)
    void runApp(development, 'release', known ? taskId : undefined)
  }
  const openProgress = (app: AppInfo) => openDevelopmentTask(app.id)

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
  // The Plus panel's tools attach/capture an image or start voice input where the provider has speech.
  const plusEntries: ActionEntry[] = [
    { key: 'image', Icon: ImagePlus, tone: 'accent', name: t('composer.attach'), run: () => imageInputRef.current?.click() },
    { key: 'camera', Icon: Camera, tone: 'accent', name: t('composer.camera'), run: () => void takePhoto() },
    ...(speechSupported
      ? [{ key: 'voice', Icon: Mic, tone: 'accent', name: t('composer.voice'), run: () => { if (voice === 'recording') void stopVoice(); else void startVoice() } }]
      : []),
  ]
  const launcherOf = (app: AppInfo): PlusAppEntry => {
    const { Icon, tone } = appearanceOf(app, apps)
    return { key: app.id, icon: Icon, tone, ...developmentAppearance(app), name: app.name, run: () => { void runApp(app) } }
  }
  const launcherEntries = installedApps.map(launcherOf)
  const entriesById = new Map<string, PlusAppEntry>()
  for (const entry of launcherEntries) entriesById.set(entry.key, entry)
  const recentEntries = recentAppIds.map((id) => entriesById.get(id)).filter((entry): entry is PlusAppEntry => !!entry)
  // One grid: recently launched Apps lead, newest first, then every other App in launcher order.
  const appEntries = [...recentEntries, ...launcherEntries.filter((entry) => !recentAppIds.includes(entry.key))]

  /** A welcome suggestion fills the assistant's composer. */
  const startSuggestion = (prompt: string) => {
    setInput(prompt)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  // Storage state unknown on cold start or the saved session not applied yet: the brand tile covers the
  // page, so no default screen or authorize gate flashes for the bridge round-trips.
  const booted = restored || !!storageError || storageStatus?.granted === false
  const [bootGone, setBootGone] = useState(false)
  const finishBoot = useCallback(() => setBootGone(true), [])
  // The native launch splash fades out only over finished content: the chat under its wallpaper, or the
  // authorization gate. Two frames in, that content has been submitted; the native side times out too.
  const settled = bootGone && wallpaperReady
  useEffect(() => {
    if (!settled) return
    let second = 0
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => void launch.ready()) })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
  }, [settled])

  // How close the context is to its compaction trigger after the latest completed reply.
  const latestUsage = active
    ? [...active.messages].reverse().find((message) => message.role === 'assistant' && message.usage?.context)?.usage
    : undefined
  const lastContextTokens = latestUsage?.context
  const contextWindow = config.contextWindow && config.contextWindow > 0 ? config.contextWindow : modelInfo(config.provider, config.model).contextWindow
  const triggerTokens = contextWindow
    * (config.compactionPercent && config.compactionPercent > 0 ? config.compactionPercent : DEFAULT_COMPACTION_PERCENT) / 100
  const contextPercent = lastContextTokens && triggerTokens > 0
    ? Math.min(100, lastContextTokens / triggerTokens * 100)
    : undefined

  return <>
    {!bootGone && <BootScreen leaving={booted} onGone={finishBoot} />}
    {!booted ? null : !storageStatus?.granted
      ? <StorageGate status={storageStatus} error={storageError} onAuthorize={() => void requestSharedStorage()} t={t} />
      : <div className="app-shell">
    {active && <main className={`screen craft-screen wallpaper-${typeof wallpaper === 'string' ? wallpaper : 'image'}`}
      style={typeof wallpaper === 'object' ? { backgroundImage: `url("${wallpaper.uri}")` } : undefined}>
      <ConversationView active={active} apps={apps} locale={locale}
        speechSupported={speechSupported}
        speakingId={speakingId} speechBusyId={speechBusyId} onToggleSpeech={(id, text) => void toggleSpeech(id, text)}
        onRunApp={(app) => void runApp(app)} onSuggestion={startSuggestion}
        sessionOf={(id) => conversations.peek(id)} onAppProgress={openProgress}
        atBottom={atBottom} onScrollToLatest={scrollToLatest} conversationRef={conversationRef} onScroll={onConversationScroll} t={t} />

      <Composer input={input} onInput={setInput} onSend={send} busy={busy} onStop={stopAgent}
        placeholder={composerPlaceholder}
        tips={[t('composer.tip.create'), ...(speechSupported ? [t('composer.tip.voice')] : []), t('composer.tip.image')]} panel={panel} onPanel={setPanel}
        voice={voice} onVoice={() => { if (voice === 'recording') void stopVoice(); else void startVoice() }}
        pendingImage={pendingImage} onPickImage={pickImage} onRemoveImage={() => setPendingImage(undefined)}
        matches={quickMatches} plusEntries={plusEntries} appEntries={appEntries} development={development}
        onOpenDevelopment={openDevelopmentTask}
        contextPercent={contextPercent} contextBreakdown={latestUsage?.breakdown}
        contextWindowTokens={contextWindow} contextTriggerTokens={triggerTokens}
        composerRef={composerRef} imageInputRef={imageInputRef} t={t} />
    </main>}
    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>}
  </>
}
