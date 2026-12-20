import { AgentRuntime } from '../agent/AgentRuntime'
import type { AgentEvent, AgentHooks, ConfirmationKind, AppLayer, WorkAction, WorkSessionResult } from '../agent/contracts'
import { COMPACTION_DIVIDER_TEXT } from '../agent/context'
import type { ModelMessage } from '../agent/context'
import { memoryForModels } from '../agent/memory'
import { assistantContextStore, appContextStore } from '../agent/contextStore'
import type { ModelContextStore } from '../agent/contextStore'
import { appStore, generalStore } from '../platform/native'
import type { ChatMessage, AppInfo, AppWorkState, TaskUsageRecord, TokenUsage, TodoItem, WorkStep } from '../shared/types'
import { GENERAL_PLAN_KEY, NEW_APP_PLAN_KEY, readTodo, writeTodo } from '../agent/plan'
import { beginTodoItems, settleTodoItems } from '../agent/planState'
import type { Confirmation } from './confirmations'

export const GENERAL_KEY = GENERAL_PLAN_KEY
export const NEW_APP_KEY = NEW_APP_PLAN_KEY

/** The Development App keeps only the newest development steps. */
const STEP_LIMIT = 400
/** Usage records retained per App work session (newest last). */
const TASK_RECORD_LIMIT = 30
/** Per-task model round timestamps retained for diagnostics. */
const TASK_ROUND_LIMIT = 500

/** What a conversation needs from the registry that owns it. */
export interface ConversationOwner {
  changed(): void
  lastReplyReady: boolean
  general(): Conversation
  bound(conversation: Conversation, app: AppInfo): void
  appsChanged(): Promise<void>
  work(action: WorkAction, brief: string | undefined, app: AppInfo | undefined): Promise<WorkSessionResult>
  manageApp(app: AppInfo, layer: AppLayer): Promise<void>
  workFinished(app: AppInfo): void
  assertAppIdle(app: AppInfo): void
  requestConfirmation(source: Conversation, action: string, kind: ConfirmationKind): Promise<boolean>
  resolveCurrentConfirmation(approved: boolean): void
  cancelConfirmations(source: Conversation): void
  isWaitingForConfirmation(source: Conversation): boolean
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
  /** The latest finished or failed App work report, durable across restarts. */
  lastReport = ''
  /** Completed App task usage records, oldest first, durable across restarts. */
  taskRecords: TaskUsageRecord[] = []
  /** Live usage of the running App task, updated after each model round/tool fee. */
  liveTaskUsage: TokenUsage | undefined
  /** Model request start timestamps of the running App task. */
  liveRoundTimes: number[] = []
  busy = false
  /** The assistant chat's visible confirmation card; owned by the confirmation queue. */
  confirmation: Confirmation | undefined
  private readonly outbox: string[] = []
  /** Brief currently running in an App session; persisted so process death can resume it. */
  private activeBrief: string | undefined
  /** The first brief loaded from an interrupted run may already end the saved model context. */
  private recovering = false
  private workWrites: Promise<void> = Promise.resolve()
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
  private discarded = false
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
  onUsage: (usage) => {
    if (this.isGeneral) return
    this.liveTaskUsage = usage
    this.emit()
  },
  onModelRound: (at) => {
    if (this.isGeneral) return
    this.liveRoundTimes.push(at)
    if (this.liveRoundTimes.length > TASK_ROUND_LIMIT) this.liveRoundTimes.shift()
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
      if (previousKey !== this.key) {
        // The new-App mailbox no longer owns the run once the App exists.
        await appStore.saveWorkState(previousKey, { queue: [] }).catch(() => {})
        await this.saveWork()
      }
      this.owner.bound(this, app)
      this.owner.general().showWork(app)
      this.emit()
    },
    confirm: (action, kind) => this.owner.requestConfirmation(this, action, kind),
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
    assertAppIdle: (app) => this.owner.assertAppIdle(app),
  }

  constructor(
    /** GENERAL_KEY or NEW_APP_KEY for as long as no App is bound. */
    private unboundKey: string,
    app: AppInfo | undefined,
    private readonly owner: ConversationOwner,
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

  /** True while this conversation's own run is parked on a confirmation in the assistant chat. */
  get waitingForConfirmation(): boolean {
    return this.owner.isWaitingForConfirmation(this)
  }

  /** Only the assistant has persisted UI messages; App work reports live in the assistant chat. */
  load(): Promise<void> {
    this.history ??= (async () => {
      const saved = await readTodo(this.key)
      this.todos = settleTodoItems(saved)
      if (this.todos !== saved) await writeTodo(this.key, this.todos)
      if (!this.isGeneral) {
        const state = await appStore.getWorkState(this.key)
        // A brief that was active when the process died runs again ahead of waiting briefs.
        this.outbox.length = 0
        if (state.active) this.outbox.push(state.active)
        this.outbox.push(...state.queue)
        this.recovering = Boolean(state.active)
        this.lastReport = state.report ?? ''
        this.taskRecords = state.tasks ?? []
        if (state.active) void this.saveWork()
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

  /** Number of briefs waiting behind the active run in this mailbox. */
  get queued(): number {
    return this.outbox.length
  }

  /** The session still owns a brief (running, starting, or waiting in its mailbox). */
  get pending(): boolean {
    return this.busy || this.activeBrief !== undefined || this.outbox.length > 0
  }

  /** Starts recovered briefs after load; no-op for an empty or already running session. */
  resume(): void {
    if (!this.isGeneral && !this.busy && this.outbox.length) void this.pump()
  }

  /** Post without awaiting the model. The App id remains the durable address across app restarts. */
  post(prompt: string): Pick<WorkSessionResult, 'accepted' | 'status' | 'queued'> {
    const queued = this.busy || this.outbox.length > 0
    this.outbox.push(prompt)
    if (!this.isGeneral) void this.saveWork()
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

  async send(prompt: string, image?: string, reuseTrailingPrompt = false): Promise<void> {
    if (this.busy) return
    let failed = false
    this.busy = true
    this.stopRequested = false
    this.startedAt = Date.now()
    this.liveTaskUsage = undefined
    this.liveRoundTimes = []
    this.emit()
    try {
      // The history is read before anything is appended, so a message sent the moment the
      // conversation opens is not overwritten by it.
      await this.load()
      if (!this.isGeneral) {
        // A new request is a new task: archive a finished plan so old progress never masquerades as current work.
        const nextPlan = beginTodoItems(this.todos)
        if (nextPlan !== this.todos) {
          this.todos = nextPlan
          await writeTodo(this.key, nextPlan)
          this.emit()
        }
      }
      this.replyStartedAt = performance.now()
      const runtime = await this.agent()
      if (this.stopRequested) runtime.abort()
      await runtime.run(prompt, image, !this.isGeneral && reuseTrailingPrompt ? { reuseTrailingPrompt: true } : undefined)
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
      if (!this.isGeneral) {
        const last = this.messages.slice().reverse().find((message) => message.role === 'assistant')
        if (last && (!failed || !this.stopRequested)) {
          this.lastReport = last.failed ? `Work session failed: ${last.text}` : last.text
        }
        const usage = this.liveTaskUsage
        if (usage && ((usage.input ?? 0) > 0 || (usage.output ?? 0) > 0 || (usage.requests ?? 0) > 0 || (usage.webRequests ?? 0) > 0)) {
          const record: TaskUsageRecord = {
            id: crypto.randomUUID(),
            startedAt: this.startedAt,
            finishedAt: Date.now(),
            input: usage.input,
            output: usage.output,
            cache: usage.cache,
            requests: usage.requests ?? 0,
            webRequests: usage.webRequests ?? 0,
            cost: usage.cost ?? 0,
            failed: failed || undefined,
            rounds: this.liveRoundTimes.length ? [...this.liveRoundTimes] : undefined,
          }
          this.taskRecords = [...this.taskRecords.slice(-(TASK_RECORD_LIMIT - 1)), record]
        }
        this.liveTaskUsage = undefined
        this.liveRoundTimes = []
      }
      this.emit()
      // A deliberate Stop is not an asynchronous work report; real failures still reach the chat.
      if (!this.isGeneral && this.app && (!failed || !this.stopRequested)) this.owner.workFinished(this.app)
    }
  }

  /** Ends the run at the next round and drops briefs still waiting in this mailbox. */
  stop(): void {
    this.outbox.length = 0
    this.activeBrief = undefined
    this.owner.cancelConfirmations(this)
    if (!this.isGeneral) void this.saveWork()
    if (!this.busy) return
    this.stopRequested = true
    this.runtime?.abort()
  }

  /** Answers the confirmation currently shown in the assistant chat. */
  resolveConfirmation(approved: boolean): void {
    if (!this.isGeneral) return
    this.owner.resolveCurrentConfirmation(approved)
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

  /** Re-emits the current state so the visible chat refreshes confirmation cards. */
  touch(): void {
    this.emit()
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
    // App work has ephemeral UI state only; its model working set and mailbox are checkpointed separately.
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
    this.discarded = true
    this.stop()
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

  /** Serializes writes of one App's mailbox snapshot; the latest state wins on disk. */
  private persistWork(): Promise<void> {
    if (this.isGeneral || this.discarded) return Promise.resolve()
    const state: AppWorkState = {
      queue: [...this.outbox],
      active: this.activeBrief,
      report: this.lastReport || undefined,
      tasks: this.taskRecords.length ? this.taskRecords : undefined,
    }
    const key = this.key
    const operation = this.workWrites.then(() => appStore.saveWorkState(key, state))
    this.workWrites = operation.then(() => undefined, () => undefined)
    return operation
  }

  private async saveWork(): Promise<void> {
    try {
      await this.persistWork()
    } catch (error) {
      console.error('Could not save App work state', error)
    }
  }

  private async pump(): Promise<void> {
    if (this.busy || this.activeBrief !== undefined) return
    const prompt = this.outbox.shift()
    if (prompt === undefined) {
      if (this.activeBrief !== undefined) {
        this.activeBrief = undefined
        if (!this.isGeneral) await this.saveWork()
      }
      return
    }
    const recovery = this.recovering
    this.recovering = false
    this.activeBrief = prompt
    if (!this.isGeneral) await this.saveWork()
    // Stop can arrive while the mailbox snapshot is being written; it clears activeBrief and queue.
    if (this.activeBrief !== prompt) {
      if (!this.isGeneral) await this.saveWork()
      return
    }
    await this.send(prompt, undefined, recovery)
    this.activeBrief = undefined
    if (!this.isGeneral) await this.saveWork()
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
