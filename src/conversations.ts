import { AgentRuntime, AWAITING_PREVIEW_STATUS } from './agent/AgentRuntime'
import { STOP_MESSAGE } from './agent/modelClient'
import type { AgentEvent, AgentHooks, ConfirmationKind, GiftRemoval, WorkAction, WorkSessionResult } from './agent/hooks'
import type { ModelMessage } from './agent/context'
import { memoryForModels } from './agent/memory'
import { appActive, onAppActiveChange } from './foreground'
import { conversationStore, runtime } from './native/craft'
import type { ChatMessage, Gift } from './types'

export const GENERAL_KEY = '__general__'
export const NEW_GIFT_KEY = '__new__'

export interface Confirmation {
  action: string
  /** What the card is about; the screen picks its body and button text from it. */
  kind: ConfirmationKind
  resolve: (approved: boolean) => void
}

/** What the app does when an agent created or changed a Gift. */
export interface ConversationHost {
  giftsChanged(): Promise<void>
  /** Starts, queues, inspects or stops a persistent Gift work session without leaving the assistant. */
  work(action: WorkAction, brief: string | undefined, gift: Gift | undefined): Promise<WorkSessionResult>
  /** Removes a layer of a Gift the user approved; rejects while that Gift's conversation is still working. */
  manageGift(gift: Gift, layer: GiftRemoval): Promise<void>
}

/**
 * One conversation with its agent: the general chat, a Gift not created yet, or a Gift.
 * State lives here rather than in the app component, so an agent keeps working and
 * recording into its own conversation while the user is elsewhere in the app.
 */
export class Conversation {
  /** Changes with every update; the value React subscribes to. */
  revision = 0
  gift: Gift | undefined
  messages: ChatMessage[] = []
  hasOlder = false
  loadingOlder = false
  status = ''
  /** The assistant reply streaming in right now; shown live, persisted only once it is complete. */
  liveText = ''
  busy = false
  confirmation: Confirmation | undefined
  /** Its screen is the one on show. */
  visible = false

  private readonly previewWaiters = new Set<() => void>()
  private readonly outbox: string[] = []
  private history: Promise<void> | undefined
  private firstSeq: number | undefined
  private deltaFrame: number | undefined
  private writeQueue: Promise<void> = Promise.resolve()
  private readonly pendingEvents: AgentEvent[] = []
  private runtime: AgentRuntime | undefined
  private runtimeReady: Promise<AgentRuntime> | undefined
  private stopRequested = false
  private replyStartedAt: number | undefined
  private readonly hooks: AgentHooks = {
    onStatus: (text) => {
      if (this.isGeneral) this.status = text
      this.emit()
    },
    onDelta: (text) => {
      this.liveText = text
      if (this.deltaFrame !== undefined) return
      this.deltaFrame = requestAnimationFrame(() => {
        this.deltaFrame = undefined
        this.emit()
      })
    },
    onEvent: (event) => this.handleEvent(event),
    onGiftsChanged: async () => {
      await this.owner.giftsChanged()
    },
    onGiftSelected: (gift) => {
      this.gift = gift
      this.owner.bound(this, gift)
      const pending = this.pendingEvents.splice(0)
      // Enqueue synchronously so every later tool/final event follows the binding events.
      const flushing = pending.map((event) => this.persistEvent(event))
      void Promise.all(flushing).catch((error: unknown) => console.error('Could not persist initial Gift events', error))
      this.owner.general().showWork(gift)
      this.emit()
    },
    confirm: (action, kind) => this.isGeneral
      ? this.requestConfirmation(action, kind)
      : this.owner.general().requestConfirmation(action, kind),
    onContext: async (jsonl, lastSeq) => {
      if (this.gift || this.isGeneral) await conversationStore(this.gift?.id).saveModelContext(lastSeq, jsonl)
    },
    beforePreview: () => this.awaitPreviewable(),
    onWork: (action, brief, gift) => this.owner.work(action, brief, gift),
    onWorkOpened: (gift) => this.owner.general().showWork(gift),
    onManageGift: (gift, layer) => this.owner.manageGift(gift, layer),
  }

  constructor(
    /** GENERAL_KEY or NEW_GIFT_KEY for as long as no Gift is bound. */
    private unboundKey: string,
    gift: Gift | undefined,
    private readonly owner: Conversations,
  ) {
    this.gift = gift
  }

  get key(): string {
    return this.gift?.id ?? this.unboundKey
  }

  get isGeneral(): boolean {
    return !this.gift && this.unboundKey === GENERAL_KEY
  }

  get isNew(): boolean {
    return !this.gift && this.unboundKey === NEW_GIFT_KEY
  }

  /** Reads only the newest window; older UI events stay in SQLite until requested. */
  load(): Promise<void> {
    this.history ??= (async () => {
      if (!this.gift && !this.isGeneral) return
      const page = await conversationStore(this.gift?.id).page(undefined, 50)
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
      const page = await conversationStore(this.gift?.id).page(this.firstSeq, 50)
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

  /** Post without awaiting the model. The Gift id remains the durable address across app restarts. */
  post(prompt: string): Pick<WorkSessionResult, 'accepted' | 'status' | 'queued'> {
    const queued = this.busy || this.outbox.length > 0
    this.outbox.push(prompt)
    void this.pump()
    return { accepted: true, status: queued ? 'queued' : 'running', queued: this.outbox.length }
  }

  /** A background session completed: show its report now and make it visible to the next model round. */
  async receiveWorkReport(gift: Gift, report: string): Promise<void> {
    await this.load()
    const agent = await this.agent()
    const models: ModelMessage[] = [{ role: 'user', content: `[Asynchronous work report from Gift "${gift.name}" (id: ${gift.id})]\n${report}` }]
    const seq = await this.handleEvent({
      id: crypto.randomUUID(), models,
      ui: { role: 'assistant', text: `**${gift.name} · Gift work report**\n\n${report}` },
    })
    await agent.acceptExternalMessage(models, seq)
  }

  async send(prompt: string, image?: string): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.stopRequested = false
    this.emit()
    try {
      // The history is read before anything is appended, so a message sent the moment the
      // conversation opens is not overwritten by it.
      await this.load()
      this.replyStartedAt = performance.now()
      const runtime = await this.agent()
      if (this.stopRequested) runtime.abort()
      await runtime.run(prompt, image)
    } catch (error) {
      this.liveText = ''
      this.append('assistant', error instanceof Error ? error.message : String(error))
    } finally {
      this.busy = false
      this.liveText = ''
      this.status = ''
      this.emit()
      if (!this.isGeneral && this.gift) this.owner.workFinished(this.gift)
    }
  }

  /** Ends the run at the next round and drops briefs still waiting in this mailbox. */
  stop(): void {
    this.outbox.length = 0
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
    void runtime.closePreview().catch(() => {})
    this.confirmation = { action, kind, resolve }
    this.emit()
    return promise
  }

  /** Adds an app-originated UI event, such as a rollback result. */
  append(role: ChatMessage['role'], text: string, image?: string, durationMs?: number): void {
    void this.handleEvent({ id: crypto.randomUUID(), ui: { role, text, image, durationMs } })
      .catch((error: unknown) => console.error('Could not persist conversation event', error))
  }

  /** A status shown while this conversation is the assistant's, or relayed from a work session. */
  showStatus(text: string): void {
    this.status = text
    this.emit()
  }

  /** Shows a Gift the assistant or a work session opened as a card; the model never sees it. */
  showWork(gift: Gift): void {
    void this.handleEvent({ id: crypto.randomUUID(), ui: { role: 'work', text: '', giftId: gift.id } })
      .catch((error: unknown) => console.error('Could not persist Gift card', error))
  }

  private async handleEvent(event: AgentEvent): Promise<number> {
    let message: ChatMessage | undefined
    if (event.ui) {
      const durationMs = event.ui.role === 'assistant' && event.ui.durationMs === undefined && this.replyStartedAt !== undefined
        ? Math.max(0, Math.round(performance.now() - this.replyStartedAt))
        : event.ui.durationMs
      message = { id: event.id, ...event.ui, durationMs, createdAt: Date.now() }
      this.messages.push(message)
      if (event.ui.role === 'assistant') {
        this.liveText = ''
        if (this.deltaFrame !== undefined) cancelAnimationFrame(this.deltaFrame)
        this.deltaFrame = undefined
      }
      this.emit()
    }
    return this.persistEvent(event, message)
  }

  private persistEvent(event: AgentEvent, message?: ChatMessage): Promise<number> {
    if (this.isNew) {
      this.pendingEvents.push(event)
      return Promise.resolve(0)
    }
    if (!this.gift && !this.isGeneral) return Promise.resolve(0)
    const store = conversationStore(this.gift?.id)
    const memory = this.isGeneral && event.models?.length ? memoryForModels(event.models) : undefined
    let seq = 0
    const operation = this.writeQueue.then(async () => {
      const ui = event.ui ? message ?? { id: event.id, ...event.ui, createdAt: Date.now() } : undefined
      seq = await store.appendEvent({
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

  setVisible(visible: boolean): void {
    this.visible = visible
    this.resumePreview()
  }

  /** The app came back to the front: a waiting preview may now open. */
  appInFront(): void {
    this.resumePreview()
  }

  /** A deleted Gift takes its conversation with it; a pending question counts as declined. */
  discard(): void {
    this.stop()
    this.resolveConfirmation(false)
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
      const runtime = new AgentRuntime(this.hooks, this.gift, this.gift || this.isNew ? 'gift' : 'general')
      if (this.gift || this.isGeneral) {
        const context = await conversationStore(this.gift?.id).getModelContext()
        runtime.restoreContext(context.snapshot, context.lastSeq, context.tail)
      }
      this.runtime = runtime
      return runtime
    })().catch((error: unknown) => {
      this.runtimeReady = undefined
      throw error
    })
    return this.runtimeReady
  }

  /**
   * A preview takes the whole screen. The assistant opens one only while it is on show; a
   * background work session may open one whenever Craft is in front. A stop ends the wait.
   */
  private async awaitPreviewable(): Promise<void> {
    if (appActive() && (this.visible || !this.isGeneral)) return
    const previous = this.status
    const { promise, resolve } = Promise.withResolvers<void>()
    this.previewWaiters.add(resolve)
    this.status = AWAITING_PREVIEW_STATUS
    this.emit()
    const stopped = setInterval(() => {
      if (this.stopRequested) resolve()
    }, 200)
    try {
      await promise
    } finally {
      clearInterval(stopped)
      this.previewWaiters.delete(resolve)
      this.status = previous
      this.emit()
    }
    if (this.stopRequested) throw new Error(STOP_MESSAGE)
  }

  private resumePreview(): void {
    if (!(appActive() && (this.visible || !this.isGeneral))) return
    const waiters = [...this.previewWaiters]
    this.previewWaiters.clear()
    waiters.forEach((resolve) => resolve())
  }
}

export class Conversations {
  /** Changes with every update of any conversation. */
  revision = 0
  private readonly items = new Map<string, Conversation>()
  private readonly listeners = new Set<() => void>()
  private reportDelivery: Promise<void> = Promise.resolve()

  /** How the app hears what an agent did; connected once the app is mounted. */
  private host: ConversationHost | undefined

  constructor() {
    onAppActiveChange(() => this.items.forEach((conversation) => conversation.appInFront()))
  }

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

  forGift(gift: Gift): Conversation {
    return this.items.get(gift.id) ?? this.create(undefined, gift)
  }

  /** The conversation of a Gift that is not created yet. One that is still working is kept. */
  fresh(): Conversation {
    const current = this.items.get(NEW_GIFT_KEY)
    if (current?.busy) return current
    return this.create(NEW_GIFT_KEY)
  }

  remove(key: string): void {
    this.items.get(key)?.discard()
    this.items.delete(key)
    this.changed()
  }

  /** The agent of `conversation` created its Gift: the conversation now lives under the Gift's id. */
  bound(conversation: Conversation, gift: Gift): void {
    for (const [current, item] of this.items) {
      if (item === conversation) this.items.delete(current)
    }
    this.items.set(gift.id, conversation)
  }

  giftsChanged(): Promise<void> {
    return this.host?.giftsChanged() ?? Promise.resolve()
  }

  work(action: WorkAction, brief: string | undefined, gift: Gift | undefined): Promise<WorkSessionResult> {
    return this.host?.work(action, brief, gift) ?? Promise.resolve({ accepted: false, status: 'idle' })
  }

  /** Completion is an event, not the return value of work start/send. */
  workFinished(gift: Gift): void {
    const conversation = this.peek(gift.id)
    const report = conversation?.messages.slice().reverse().find((message) => message.role === 'assistant')?.text
    if (!report) return
    const general = this.general()
    general.showStatus('')
    this.reportDelivery = this.reportDelivery.then(() => general.receiveWorkReport(gift, report)).catch((error: unknown) => {
      general.append('assistant', `Could not deliver ${gift.name}'s work report: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  manageGift(gift: Gift, layer: GiftRemoval): Promise<void> {
    return this.host?.manageGift(gift, layer) ?? Promise.reject(new Error('Gifts cannot be managed from this conversation'))
  }

  /** Stopping the assistant also stops every work session it is supervising. */
  stopAll(): void {
    this.items.forEach((conversation) => conversation.stop())
  }

  private create(unboundKey?: string, gift?: Gift): Conversation {
    const conversation = new Conversation(unboundKey ?? NEW_GIFT_KEY, gift, this)
    this.items.set(conversation.key, conversation)
    return conversation
  }

  changed(): void {
    this.revision++
    this.listeners.forEach((listener) => listener())
  }
}
