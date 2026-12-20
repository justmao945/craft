import { AgentRuntime } from '../agent/AgentRuntime'
import type { AgentEvent, AgentHooks, ConfirmationKind, AppLayer, WorkAction, WorkSessionResult } from '../agent/contracts'
import { COMPACTION_DIVIDER_TEXT } from '../agent/context'
import type { ModelMessage } from '../agent/context'
import { memoryForModels } from '../agent/memory'
import { assistantContextStore, appContextStore } from '../agent/contextStore'
import type { ModelContextStore } from '../agent/contextStore'
import { generalStore, preview } from '../platform/native'
import type { ChatMessage, AppInfo, TodoItem, WorkStep } from '../shared/types'
import { GENERAL_PLAN_KEY, NEW_APP_PLAN_KEY, readTodo, writeTodo } from '../agent/plan'
import { settleTodoItems } from '../agent/planState'

export const GENERAL_KEY = GENERAL_PLAN_KEY
const NEW_APP_KEY = NEW_APP_PLAN_KEY

/** The Development App keeps only the newest development steps. */
const STEP_LIMIT = 400

export interface Confirmation {
  action: string
  /** What the card is about; the screen picks its body and button text from it. */
  kind: ConfirmationKind
  resolve: (approved: boolean) => void
}

/** What the app does when an agent created or changed an App. */
export interface ConversationHost {
  appsChanged(): Promise<void>
  /** Starts, queues, inspects or stops a persistent App work session without leaving the assistant. */
  work(action: WorkAction, brief: string | undefined, app: AppInfo | undefined): Promise<WorkSessionResult>
  /** Removes a layer of an App the user approved; rejects while that App's conversation is still working. */
  manageApp(app: AppInfo, layer: AppLayer): Promise<void>
}

/**
 * One conversation with its agent: the general chat, an App not created yet, or an App.
 * State lives here rather than in the app component, so an agent keeps working and
 * recording into its own conversation while the user is elsewhere in the app.
 */
export class Conversation {
  /** Changes with every update; the value React subscribes to. */
  revision = 0
  app: AppInfo | undefined
  messages: ChatMessage[] = []
  hasOlder = false
  loadingOlder = false
  status = ''
  /** The persistent shared task plan; never appended to model context or memory. */
  todos: TodoItem[] = []
  /** The assistant reply streaming in right now; shown live, persisted only once it is complete. */
  liveText = ''
  /** The development process of an App work session, oldest first: each round, remark and tool call. */
  steps: WorkStep[] = []
  /** Reasoning streamed so far in the running model round; live in chat, never persisted. */
  liveReasoning = ''
  /** When the current or last run began, in epoch milliseconds. */
  startedAt = 0
  busy = false
  confirmation: Confirmation | undefined
  private readonly outbox: string[] = []
  private history: Promise<void> | undefined
  private firstSeq: number | undefined
  private deltaFrame: number | undefined
  private lastHiddenStreamEmit = 0
  private lastHiddenStreamText = false
  private writeQueue: Promise<void> = Promise.resolve()
  private contextStore: ModelContextStore | undefined
  private runtime: AgentRuntime | undefined
  private runtimeReady: Promise<AgentRuntime> | undefined
  private stopRequested = false
  private replyStartedAt: number | undefined
    private readonly hooks: AgentHooks = {
      onStatus: (text) => {
        this.status = text
        this.emit()
      },
      onDelta: (text) => this.stream(() => { this.liveText = text }, true),
      onReasoning: (text) => {
        if (!this.isGeneral) this.stream(() => { this.liveReasoning = text }, false)
      },
      onStep: (step) => {
        if (this.isGeneral) return
        // A round takes the reasoning streamed while it ran; a remark takes over from the text
        // streamed before it, so the page shows it once.
        const entry = step.kind === 'round' && step.doneAt ? { ...step, reasoning: this.liveReasoning } : step
        if (entry.kind === 'note') {
          this.liveText = ''
          this.liveReasoning = ''
        }
        const index = this.steps.findIndex((item) => item.id === entry.id)
        this.steps = index < 0 ? [...this.steps, entry] : this.steps.map((item, at) => at === index ? entry : item)
        if (this.steps.length > STEP_LIMIT) this.steps = this.steps.slice(-STEP_LIMIT / 2)
        this.emit()
      },
    onEvent: (event) => this.handleEvent(event),
    onCompacted: (count) => {
      // Only the assistant's chat has a transcript; an App session keeps no UI history.
      if (this.isGeneral) this.append('status', `${COMPACTION_DIVIDER_TEXT}:${count}`)
    },
    onAppsChanged: async () => {
      await this.owner.appsChanged()
    },
    onAppSelected: async (app) => {
      const previousKey = this.key
      this.app = app
      this.contextStore = appContextStore(app.id)
      if (this.todos.length) {
        await writeTodo(this.key, this.todos)
        await writeTodo(previousKey, [])
      }
      this.owner.bound(this, app)
      this.owner.general().showWork(app)
      this.emit()
    },
    confirm: (action, kind) => this.isGeneral
      ? this.requestConfirmation(action, kind)
      : this.owner.general().requestConfirmation(action, kind),
    onContext: async (jsonl, lastSeq) => {
      await this.contextStore?.save(jsonl, lastSeq)
    },
    onTodo: async (items) => {
      await writeTodo(this.key, items)
      this.todos = items
      this.emit()
    },
    onWork: (action, brief, app) => this.owner.work(action, brief, app),
    onWorkOpened: (app) => this.owner.general().showWork(app),
    onManageApp: (app, layer) => this.owner.manageApp(app, layer),
  }

  constructor(
    /** GENERAL_KEY or NEW_APP_KEY for as long as no App is bound. */
    private unboundKey: string,
    app: AppInfo | undefined,
    private readonly owner: Conversations,
  ) {
    this.app = app
    this.contextStore = app ? appContextStore(app.id) : unboundKey === GENERAL_KEY ? assistantContextStore : undefined
  }

  get key(): string {
    return this.app?.id ?? this.unboundKey
  }

  get isGeneral(): boolean {
    return !this.app && this.unboundKey === GENERAL_KEY
  }

  get isNew(): boolean {
    return !this.app && this.unboundKey === NEW_APP_KEY
  }

  /** Only the assistant has persisted UI messages; App work reports live in the assistant chat. */
  load(): Promise<void> {
    this.history ??= (async () => {
      const saved = await readTodo(this.key)
      this.todos = settleTodoItems(saved)
      if (this.todos !== saved) await writeTodo(this.key, this.todos)
      // Publish the restored plan immediately so the Development App updates on first load.
      if (!this.isGeneral) {
        this.emit()
        return
      }
      const page = await generalStore.page(undefined, 50)
      this.messages = page.messages
      this.hasOlder = page.hasOlder
      this.firstSeq = page.firstSeq
      this.emit()
    })().catch((error: unknown) => {
      this.history = undefined
      throw error
    })
    return this.history
  }

  /** Prepend one older page; the view restores its scroll anchor after this resolves. */
  async loadOlder(): Promise<void> {
    if (!this.hasOlder || this.loadingOlder || this.firstSeq === undefined) return
    this.loadingOlder = true
    this.emit()
    try {
      const page = await generalStore.page(this.firstSeq, 50)
      this.messages = [...page.messages, ...this.messages]
      this.firstSeq = page.firstSeq ?? this.firstSeq
      this.hasOlder = page.hasOlder
    } finally {
      this.loadingOlder = false
      this.emit()
    }
  }

  /** Number of briefs waiting behind the active run in this persistent mailbox. */
  get queued(): number {
    return this.outbox.length
  }

  /** Post without awaiting the model. The App id remains the durable address across app restarts. */
  post(prompt: string): Pick<WorkSessionResult, 'accepted' | 'status' | 'queued'> {
    const queued = this.busy || this.outbox.length > 0
    this.outbox.push(prompt)
    void this.pump()
    return { accepted: true, status: queued ? 'queued' : 'running', queued: this.outbox.length }
  }

  /** A background session completed: show its report now and make it visible to the next model round. */
  async receiveWorkReport(app: AppInfo, report: string): Promise<void> {
    await this.load()
    const agent = await this.agent()
    const models: ModelMessage[] = [{ role: 'user', content: `[Asynchronous work report from App "${app.name}" (id: ${app.id})]\n${report}` }]
    const seq = await this.handleEvent({
      id: crypto.randomUUID(), models,
      ui: { role: 'assistant', text: `**${app.name} · App work report**\n\n${report}` },
    })
    await agent.acceptExternalMessage(models, seq)
  }

  async send(prompt: string, image?: string): Promise<void> {
    if (this.busy) return
    let failed = false
    this.busy = true
    this.stopRequested = false
    this.startedAt = Date.now()
    this.emit()
    try {
      // The history is read before anything is appended, so a message sent the moment the
      // conversation opens is not overwritten by it.
      await this.load()
      this.replyStartedAt = performance.now()
      const runtime = await this.agent()
      if (this.stopRequested) runtime.abort()
      await runtime.run(prompt, image)
      this.owner.lastReplyReady = true
    } catch (error) {
      failed = true
      this.owner.lastReplyReady = false
      this.liveText = ''
      this.append('assistant', error instanceof Error ? error.message : String(error), undefined, undefined, true)
    } finally {
      this.busy = false
      this.liveText = ''
      this.liveReasoning = ''
      this.status = ''
      const settled = settleTodoItems(this.todos)
      if (settled !== this.todos) {
        this.todos = settled
        try {
          await writeTodo(this.key, settled)
        } catch (error) {
          console.error('Could not settle the saved task plan', error)
        }
      }
      this.emit()
      // A deliberate Stop is not an asynchronous work report; real failures still reach the chat.
      if (!this.isGeneral && this.app && (!failed || !this.stopRequested)) this.owner.workFinished(this.app)
    }
  }

  /** Ends the run at the next round and drops briefs still waiting in this mailbox. */
  stop(): void {
    this.outbox.length = 0
    if (!this.busy) return
    this.stopRequested = true
    this.runtime?.abort()
  }

  resolveConfirmation(approved: boolean): void {
    this.confirmation?.resolve(approved)
    this.confirmation = undefined
    this.emit()
  }

  /** Asks the user in this conversation to approve a destructive step. */
  requestConfirmation(action: string, kind: ConfirmationKind): Promise<boolean> {
    const { promise, resolve } = Promise.withResolvers<boolean>()
    // The choice is in this conversation; a preview left on top would hide it.
    void preview.closePreview().catch(() => {})
    this.confirmation = { action, kind, resolve }
    this.emit()
    return promise
  }

  /** Adds an app-originated UI event, such as a rollback result. */
  append(role: ChatMessage['role'], text: string, image?: string, durationMs?: number, failed?: boolean): void {
    void this.handleEvent({ id: crypto.randomUUID(), ui: { role, text, image, durationMs, failed } })
      .catch((error: unknown) => console.error('Could not persist conversation event', error))
  }

  /** A status shown while this conversation is the assistant's, or relayed from a work session. */
  showStatus(text: string): void {
    this.status = text
    this.emit()
  }

  /** Shows an App the assistant or a work session opened as a card; the model never sees it. */
  showWork(app: AppInfo): void {
    void this.handleEvent({ id: crypto.randomUUID(), ui: { role: 'work', text: '', appId: app.id } })
      .catch((error: unknown) => console.error('Could not persist App card', error))
  }

  private async handleEvent(event: AgentEvent): Promise<number> {
    let message: ChatMessage | undefined
    if (event.ui) {
      const durationMs = event.ui.role === 'assistant' && event.ui.durationMs === undefined && this.replyStartedAt !== undefined
        ? Math.max(0, Math.round(performance.now() - this.replyStartedAt))
        : event.ui.durationMs
      message = { id: event.id, ...event.ui, durationMs, createdAt: Date.now() }
      // A new array each time: screens memoize on it, as they do on the steps and the plan.
      this.messages = [...this.messages, message]
      if (event.ui.role === 'assistant') {
        this.liveText = ''
        this.liveReasoning = ''
        if (this.deltaFrame !== undefined) cancelAnimationFrame(this.deltaFrame)
        this.deltaFrame = undefined
      }
      this.emit()
    }
    return this.persistEvent(event, message)
  }

  private persistEvent(event: AgentEvent, message?: ChatMessage): Promise<number> {
    // App work has ephemeral UI state only; its model working set is checkpointed as JSONL.
    if (!this.isGeneral) return Promise.resolve(0)
    const memory = event.models?.length ? memoryForModels(event.models) : undefined
    let seq = 0
    const operation = this.writeQueue.then(async () => {
      const ui = event.ui ? message ?? { id: event.id, ...event.ui, createdAt: Date.now() } : undefined
      seq = await generalStore.appendEvent({
        id: event.id,
        createdAt: ui?.createdAt ?? Date.now(),
        ui,
        model: event.models ? JSON.stringify(event.models) : undefined,
        memory,
      })
    })
    this.writeQueue = operation.then(() => undefined, () => undefined)
    return operation.then(() => seq)
  }


  /** A deleted App takes its conversation with it; a pending question counts as declined. */
  discard(): void {
    this.stop()
    this.resolveConfirmation(false)
  }

  /** Live text re-renders at most once per frame while visible. A hidden page has no frames, and
   *  its timers may be throttled or frozen, so stream changes publish directly at a bounded rate
   *  to keep the Development App's latest-output window moving. */
  private stream(update: () => void, text: boolean): void {
    update()
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      if (this.deltaFrame !== undefined) {
        cancelAnimationFrame(this.deltaFrame)
        this.deltaFrame = undefined
      }
      const now = performance.now()
      // Reasoning streams while the model decides on a tool call; publish the first content
      // delta immediately rather than letting the reasoning throttle hide it.
      const contentStart = text && !this.lastHiddenStreamText
      if (!contentStart && now - this.lastHiddenStreamEmit < 250) return
      this.lastHiddenStreamEmit = now
      this.lastHiddenStreamText = text
      this.emit()
      return
    }
    if (this.deltaFrame !== undefined) return
    this.deltaFrame = requestAnimationFrame(() => {
      this.deltaFrame = undefined
      this.emit()
    })
  }

  private emit(): void {
    this.revision++
    this.owner.changed()
  }

  private async pump(): Promise<void> {
    if (this.busy) return
    const prompt = this.outbox.shift()
    if (prompt === undefined) return
    await this.send(prompt)
    await this.pump()
  }

  private agent(): Promise<AgentRuntime> {
    this.runtimeReady ??= (async () => {
      await this.load()
      const runtime = new AgentRuntime(this.hooks, this.app, this.app || this.isNew ? 'app' : 'general')
      if (this.contextStore) {
        const context = await this.contextStore.load()
        runtime.restoreContext(context.jsonl, context.lastSeq, context.tail)
      }
      this.runtime = runtime
      return runtime
    })().catch((error: unknown) => {
      this.runtimeReady = undefined
      throw error
    })
    return this.runtimeReady
  }

}

export class Conversations {
  /** Changes with every update of any conversation. */
  revision = 0
  /** Whether the run that just ended produced a reply; the background result says it. */
  lastReplyReady = false
  private readonly items = new Map<string, Conversation>()
  private readonly listeners = new Set<() => void>()
  private reportDelivery: Promise<void> = Promise.resolve()

  /** How the app hears what an agent did; connected once the app is mounted. */
  private host: ConversationHost | undefined

  connect(host: ConversationHost): void {
    this.host = host
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  peek(key: string): Conversation | undefined {
    return this.items.get(key)
  }

  general(): Conversation {
    return this.items.get(GENERAL_KEY) ?? this.create(GENERAL_KEY)
  }

  forApp(app: AppInfo): Conversation {
    return this.items.get(app.id) ?? this.create(undefined, app)
  }

  /** The conversation of an App that is not created yet. One that is still working is kept. */
  fresh(): Conversation {
    const current = this.items.get(NEW_APP_KEY)
    if (current?.busy) return current
    return this.create(NEW_APP_KEY)
  }

  remove(key: string): void {
    this.items.get(key)?.discard()
    this.items.delete(key)
    void writeTodo(key, []).catch((error: unknown) => console.error('Could not clear todo plan', error))
    this.changed()
  }

  /** The agent of `conversation` created its App: the conversation now lives under the App's id. */
  bound(conversation: Conversation, app: AppInfo): void {
    for (const [current, item] of this.items) {
      if (item === conversation) this.items.delete(current)
    }
    this.items.set(app.id, conversation)
  }

  appsChanged(): Promise<void> {
    return this.host?.appsChanged() ?? Promise.resolve()
  }

  work(action: WorkAction, brief: string | undefined, app: AppInfo | undefined): Promise<WorkSessionResult> {
    return this.host?.work(action, brief, app) ?? Promise.resolve({ accepted: false, status: 'idle' })
  }

  /** Completion is an event, not the return value of work start/send. */
  workFinished(app: AppInfo): void {
    const conversation = this.peek(app.id)
    const report = conversation?.messages.slice().reverse().find((message) => message.role === 'assistant')?.text
    if (!report || !conversation) return
    const todos = conversation.todos
    const remaining = todos.filter((item) => item.status !== 'completed')
    const progress = todos.length
      ? `\n\nTask plan: ${todos.length - remaining.length}/${todos.length} completed.${remaining.length ? ` Remaining: ${remaining.map((item) => item.content).join('; ')}` : ''}`
      : ''
    const general = this.general()
    general.showStatus('')
    this.reportDelivery = this.reportDelivery.then(() => general.receiveWorkReport(app, report + progress)).catch((error: unknown) => {
      general.append('assistant', `Could not deliver ${app.name}'s work report: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  manageApp(app: AppInfo, layer: AppLayer): Promise<void> {
    return this.host?.manageApp(app, layer) ?? Promise.reject(new Error('Apps cannot be managed from this conversation'))
  }

  /** Stopping the assistant also stops every work session it is supervising. */
  stopAll(): void {
    this.items.forEach((conversation) => conversation.stop())
  }

  /** An agent is computing, or has briefs waiting, and not all of that rests on the user's
   *  confirmation: the app keeps running in the background while so. */
  get working(): boolean {
    let busy = 0
    for (const item of this.items.values()) if (item.busy || item.queued) busy++
    // The conversation that asked for a confirmation is parked until the user answers.
    return busy > (this.items.get(GENERAL_KEY)?.confirmation ? 1 : 0)
  }

  private create(unboundKey?: string, app?: AppInfo): Conversation {
    const conversation = new Conversation(unboundKey ?? NEW_APP_KEY, app, this)
    this.items.set(conversation.key, conversation)
    return conversation
  }

  changed(): void {
    this.revision++
    this.listeners.forEach((listener) => listener())
  }
}
