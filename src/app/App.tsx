import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera'
import { Camera, Check, ImagePlus, LayoutGrid, ListTodo } from 'lucide-react'
import { Conversations } from './conversations'
import type { AppLayer } from '../agent/contracts'
import type { Conversation } from './conversations'
import { useBackGesture } from './backGesture'
import type { ActionEntry } from '../components/workViews'
import { BootScreen, StorageGate } from '../components/Startup'
import { Composer } from '../components/Composer'
import { ConversationView } from '../components/Conversation'
import { AppsPage } from '../components/AppsPage'
import type { AppsPageRow } from '../components/AppsPage'
import { TasksPage } from '../components/TasksPage'
import type { TasksPageRow } from '../components/TasksPage'
import { WorkSessionPage } from '../components/WorkSessionPage'
import { useConversationScroll } from './useConversationScroll'
import { appearanceOf, byDate, appState, appStatus, currentTask, runnable, workingLabel } from './appPresentation'
import { refreshStoreWorks } from '../catalog/store'
import { detectLanguage, followSystemLanguage, localeOf, translate } from '../shared/i18n'
import type { Language, MessageKey } from '../shared/i18n'
import { COMPACTION_PERCENT, DEEPSEEK_CONTEXT_WINDOW, appManifest, foreground, appStore, preview } from '../platform/native'
import { useVoice } from './useVoice'
import { useBootstrap } from './useBootstrap'
import { listenForSystemActions } from './systemActions'
import type { AgentConfig, AppInfo } from '../shared/types'
import './styles.css'

/** What a removal takes away: the installed release, the development project, or the whole App. */
type RemovalScope = AppLayer | 'all'
/** The three standard pages reachable from the chat's top bar; Back walks the same stack. */
type Page = 'chat' | 'apps' | 'tasks'

export default function App() {
  const [apps, setApps] = useState<AppInfo[]>([])
  const [notice, setNotice] = useState('')
  const [language, setLanguage] = useState<Language>(detectLanguage)
  /** The open conversation. Leaving its screen does not stop its agent. */
  const [active, setActive] = useState<Conversation>()
  const [input, setInput] = useState('')
  const [config, setConfig] = useState<AgentConfig>({ apiKey: '', baseUrl: '', model: '', reasoningEffort: 'high', contextWindow: DEEPSEEK_CONTEXT_WINDOW, compactionPercent: COMPACTION_PERCENT })
  const [page, setPage] = useState<Page>('chat')
  /** The desktop's edit mode: each installed App shows a remove badge. */
  const [appsEditing, setAppsEditing] = useState(false)
  /** The development project whose session page is open inside the tasks page. */
  const [progressAppId, setProgressAppId] = useState<string>()
  /** The plus panel (image and camera actions) is on show above the composer. */
  const [plusOpen, setPlusOpen] = useState(false)
  /** The image attached to the next message, as a data URL. */
  const [pendingImage, setPendingImage] = useState<string>()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const showError = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)), [])

  const goPage = useCallback((next: Page) => {
    if (next !== 'chat') {
      composerRef.current?.blur()
      setPlusOpen(false)
    }
    if (next !== 'apps') setAppsEditing(false)
    setPage(next)
  }, [])

  const t = useCallback((key: MessageKey, vars: Record<string, string | number> = {}) => translate(language, key, vars), [language])
  const locale = localeOf(language)
  const { voice, speakingId, speechBusyId, toggleSpeech, startVoice, stopVoice } = useVoice({
    apiKey: config.apiKey, composerRef, setInput, setPlusOpen, notice: setNotice, showError, t,
  })

  const refreshApps = useCallback(async () => {
    setApps(await appStore.listApps())
  }, [])

  const [conversations] = useState(() => new Conversations())
  /** The work session on its page, and its App, while one is open. */
  const progressApp = progressAppId ? apps.find((app) => app.id === progressAppId) : undefined
  const progress = progressApp ? conversations.peek(progressApp.id) : undefined
  useSyncExternalStore(conversations.subscribe, () => page !== 'chat' || progress ? conversations.revision : active?.revision ?? conversations.revision)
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

  // Plans are durable even when their sessions are not running. Load them when the tasks page is
  // opened, not during every cold start.
  useEffect(() => {
    if (page !== 'tasks') return
    for (const app of apps) {
      if (!app.system && appState(app) !== 'published') {
        void conversations.forApp(app).load().catch(showError)
      }
    }
  }, [page, apps, conversations, showError])

  // The App Store catalog is bundled; load it once so installed rows can show their names.
  useEffect(() => { void refreshStoreWorks().catch(() => {}) }, [])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 2400)
    return () => clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (progressAppId !== undefined) setProgressAppId(undefined)
      else if (page !== 'chat') goPage('chat')
      setPlusOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [page, progressAppId, goPage])

  const { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest } = useConversationScroll({
    active, input, composerRef, settingsOpen: page !== 'chat',
  })

  // System Back: the top overlay closes first, then the open page returns to chat, then a pending
  // confirmation; from the chat the app leaves the foreground.
  useBackGesture(page !== 'chat' || progressAppId !== undefined, () => {
    if (progressAppId !== undefined && page === 'tasks') setProgressAppId(undefined)
    else { setProgressAppId(undefined); goPage('chat') }
  })
  useBackGesture(page === 'apps' && appsEditing, () => setAppsEditing(false))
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
    setProgressAppId((id) => id === app.id ? undefined : id)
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

  useEffect(() => listenForSystemActions({ setConfig, refreshApps, showError }), [refreshApps, showError])
  const busy = active?.busy ?? false
  const composerPlaceholder = t('composer.generalPlaceholder')
  const isHome = !!active?.isGeneral
  // The Apps page lists installed releases; drafts and unfinished projects live on the tasks page.
  const installedApps = apps.filter((app) => !!app.releaseSnapshotId).sort(byDate)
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
  /** Re-reads the installed Apps and the development plans shown on the tasks page. */
  const refreshTasks = useCallback(() => {
    void refreshApps()
    for (const app of apps) {
      if (!app.system && appState(app) !== 'published') {
        void conversations.forApp(app).reload().catch(showError)
      }
    }
  }, [refreshApps, apps, conversations, showError])

  /** Opens an App's development progress: its task plan, its live state and the steps of its runs. */
  const openProgress = (app: AppInfo) => {
    setPlusOpen(false)
    void conversations.forApp(app).load().catch(showError)
    goPage('tasks')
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

  const appRows: AppsPageRow[] = installedApps.map((app) => {
    const { Icon, tone } = appearanceOf(app, apps)
    return {
      id: app.id, icon: Icon, tone, name: app.name, system: app.system,
      onOpen: () => { void runApp(app, 'release') },
      onUninstall: app.system ? undefined : () => removeApp(app, 'uninstall'),
    }
  })
  const taskRows: TasksPageRow[] = developmentApps.map((app) => {
    const { Icon, tone } = appearanceOf(app, apps)
    const live = conversations.peek(app.id)
    const workingState = live && workingLabel(live, t)
    const status = appStatus(app, t, locale)
    const todos = live?.todos ?? []
    const done = todos.filter((item) => item.status === 'completed').length
    const current = currentTask(todos)
    return {
      id: app.id, icon: Icon, tone, name: app.name,
      status: workingState ? workingState.text : status.text,
      detail: workingState?.text || current?.content || status.detail || t('tasks.noPlan'),
      progress: todos.length ? t('tasks.progress', { done, total: todos.length }) : undefined,
      percent: todos.length ? Math.round(done / todos.length * 100) : 0,
      working: !!workingState,
      onOpen: () => openProgress(app),
    }
  })

  // Storage state unknown on cold start or the saved session not applied yet: show the plain page
  // background instead of flashing a default screen or the authorize gate for the bridge round-trips.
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

  return <div className="app-shell">
    {page === 'chat' && active && <main className="screen craft-screen">
      <header className="chat-top">
        <button className="round-button" aria-label={t('desktop.title')} onClick={() => goPage('apps')}><LayoutGrid size={21} /></button>
        <button className="round-button" aria-label={t('tasks.title')} onClick={() => goPage('tasks')}><ListTodo size={21} /></button>
      </header>
      <ConversationView active={active} apps={apps} locale={locale}
        speakingId={speakingId} speechBusyId={speechBusyId} onToggleSpeech={(id, text) => void toggleSpeech(id, text)}
        onRunApp={(app) => void runApp(app)} onSuggestion={startSuggestion}
        sessionOf={(id) => conversations.peek(id)} onAppProgress={openProgress}
        atBottom={atBottom} onScrollToLatest={scrollToLatest} conversationRef={conversationRef} onScroll={onConversationScroll} t={t} />

      <Composer input={input} onInput={setInput} onSend={send} busy={busy} onStop={stopAgent}
        placeholder={composerPlaceholder}
        tips={[t('composer.tip.create'), t('composer.tip.store'), t('composer.tip.voice'), t('composer.tip.image')]} plusOpen={plusOpen} onPlusOpen={setPlusOpen}
        voice={voice} onVoice={() => { if (voice === 'recording') void stopVoice(); else void startVoice() }}
        pendingImage={pendingImage} onPickImage={pickImage} onRemoveImage={() => setPendingImage(undefined)}
        matches={quickMatches} plusEntries={plusEntries}
        contextPercent={contextPercent} composerRef={composerRef} imageInputRef={imageInputRef} t={t} />
    </main>}
    {page === 'apps' && <AppsPage rows={appRows} editing={appsEditing} onEditingChange={setAppsEditing} onBack={() => goPage('chat')} t={t} />}
    {page === 'tasks' && (progress && progressApp
      ? <WorkSessionPage conversation={progress} app={progressApp} locale={locale}
        waitingConfirmation={active?.confirmation !== undefined} onBack={() => setProgressAppId(undefined)}
        onRun={runnable(progressApp) ? () => void runApp(progressApp) : undefined} t={t} />
      : <TasksPage rows={taskRows} onRefresh={refreshTasks} onBack={() => goPage('chat')} t={t} />)}
    {notice && <div className="toast"><Check size={16} />{notice}</div>}
  </div>
}
