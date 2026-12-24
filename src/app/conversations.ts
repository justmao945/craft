import { preview } from '../platform/native'
import type { ConfirmationKind, AppLayer, WorkAction, WorkSessionResult } from '../agent/contracts'
import { writeTodo } from '../agent/plan'
import type { AppInfo } from '../shared/types'
import { ConfirmationQueue } from './confirmations'
import type { Confirmation } from './confirmations'
import { Conversation, GENERAL_KEY, NEW_APP_KEY } from './conversation'
import type { ConversationOwner } from './conversationOwner'

export { Conversation, GENERAL_KEY, NEW_APP_KEY }
export type { Confirmation }

/** What the app does when an agent created or changed an App. */
export interface ConversationHost {
  appsChanged(): Promise<void>
  /** Starts, queues, inspects or stops a persistent App work session without leaving the assistant. */
  work(action: WorkAction, brief: string | undefined, app: AppInfo | undefined): Promise<WorkSessionResult>
  /** Removes a layer of an App the user approved; rejects while that App's conversation is still working. */
  manageApp(app: AppInfo, layer: AppLayer): Promise<void>
}

export class Conversations implements ConversationOwner {
  /** Changes with every update of any conversation. */
  revision = 0
  /** Whether the run that just ended produced a reply; the background result says it. */
  lastReplyReady = false
  private readonly items = new Map<string, Conversation>()
  private readonly listeners = new Set<() => void>()
  private readonly confirmationQueue = new ConfirmationQueue<Conversation>({
    current: () => this.general().confirmation,
    setCurrent: (value) => { this.general().confirmation = value },
    surface: () => { void preview.closePreview().catch(() => {}) },
  })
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
    const existing = this.items.get(app.id)
    if (existing) {
      existing.app = app
      return existing
    }
    return this.create(undefined, app)
  }

  /** The conversation of an App that is not created yet. One that is still working is kept. */
  fresh(): Conversation {
    const current = this.items.get(NEW_APP_KEY)
    if (current?.pending) return current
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

  /** Loads persisted mailboxes and resumes briefs interrupted by process death. */
  async resumePending(apps: AppInfo[]): Promise<void> {
    for (const app of apps) {
      if (app.system || !app.hasWorkspace) continue
      try {
        const conversation = this.forApp(app)
        await conversation.load()
        conversation.resume()
      } catch (error) {
        console.error(`Could not resume work for ${app.name}`, error)
      }
    }
    try {
      const fresh = this.fresh()
      await fresh.load()
      fresh.resume()
    } catch (error) {
      console.error('Could not resume new App work', error)
    }
  }

  /** Completion is an event, not the return value of work start/send. */
  workFinished(app: AppInfo): void {
    const conversation = this.peek(app.id)
    const report = conversation?.lastReport || conversation?.messages.slice().reverse().find((message) => message.role === 'assistant')?.text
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

  /** The assistant may inspect snapshots, but not mutate a project whose own session is running. */
  assertAppIdle(app: AppInfo): void {
    const live = this.peek(app.id)
    if (live?.busy || live?.queued) throw new Error(`"${app.name}" is still working; stop its work session first`)
  }

  /** Stopping the assistant also stops every work session it is supervising. */
  stopAll(): void {
    this.items.forEach((conversation) => conversation.stop())
  }

  /** An agent is computing or has briefs waiting, not merely parked on the user's confirmation. */
  get working(): boolean {
    for (const item of this.items.values()) {
      if (item.queued > 0) return true
      if (item.busy && !this.isWaitingForConfirmation(item)) return true
    }
    return false
  }

  requestConfirmation(source: Conversation, action: string, kind: ConfirmationKind): Promise<boolean> {
    const promise = this.confirmationQueue.request(source, action, kind)
    this.notifyGeneral()
    return promise
  }

  resolveCurrentConfirmation(approved: boolean): void {
    this.confirmationQueue.resolveCurrent(approved)
    this.notifyGeneral()
  }

  cancelConfirmations(source: Conversation): void {
    this.confirmationQueue.cancel(source)
    this.notifyGeneral()
  }

  isWaitingForConfirmation(source: Conversation): boolean {
    return this.confirmationQueue.isWaiting(source)
  }

  private notifyGeneral(): void {
    const general = this.items.get(GENERAL_KEY)
    if (general) general.touch()
    else this.changed()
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
