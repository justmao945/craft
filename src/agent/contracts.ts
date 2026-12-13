import type { ChatMessage, AppInfo, TodoItem, WorkStep } from '../shared/types'
import type { ModelMessage } from './context'

export interface AgentEvent {
  id: string
  models?: ModelMessage[]
  ui?: Pick<ChatMessage, 'role' | 'text' | 'image' | 'durationMs' | 'usage' | 'appId' | 'failed'>
}

/** The two removable layers of an App: the installed release and the development project. */
export type AppLayer = 'uninstall' | 'project'
/** A whole App goes too when an App Store work is removed. */
export type AppRemoval = AppLayer | 'all'
/** What a confirmation card is about; the screen picks its body and button text from it. */
export type ConfirmationKind = 'publish' | 'rollback' | AppRemoval
/** Mailbox operation against one persistent App work session. */
export type WorkAction = 'start' | 'send' | 'status' | 'stop'
/** Immediate mailbox state; completion is delivered separately as an asynchronous report. */
export interface WorkSessionResult {
  accepted?: boolean
  status: 'running' | 'queued' | 'idle' | 'stopped'
  appId?: string
  app?: string
  queued?: number
  report?: string
  todos?: TodoItem[]
}

export interface AgentHooks {
  onStatus: (text: string) => void
  /** A compaction archived this many earlier model messages; the chat shows a divider for it. */
  onCompacted?: (archivedMessages: number) => void
  /** Assistant text accumulated so far while the response streams in; not persisted. */
  onDelta?: (text: string) => void
  /** Reasoning text accumulated so far in the running model round; `subagent` while a delegate thinks. */
  onReasoning?: (text: string, subagent: boolean) => void
  /** A step of the run's development process, announced as it starts and again once it has ended. */
  onStep?: (step: WorkStep) => void
  /** Append one transactional event; returns its durable sequence for snapshot recovery. */
  onEvent: (event: AgentEvent) => Promise<number>
  onAppsChanged: () => Promise<void>
  onAppSelected: (app: AppInfo) => void | Promise<void>
  /** Asks the user to approve a destructive step; resolves false when declined. */
  confirm: (action: string, kind: ConfirmationKind) => Promise<boolean>
  /** Derived model working set; history events remain the source of truth. */
  onContext?: (jsonl: string, lastSeq: number) => Promise<void>
  /** Replaces this conversation's persistent task plan and updates its visible progress. */
  onTodo: (items: TodoItem[]) => Promise<void>
  /** Mailbox operations against persistent App sessions; start/send return without waiting for completion. */
  onWork?: (action: WorkAction, brief: string | undefined, app: AppInfo | undefined) => Promise<WorkSessionResult>
  /** An App was opened for the user; the home chat shows it as a card. */
  onWorkOpened?: (app: AppInfo) => void
  /**
   * Removes a layer of an App the user approved, or the whole App for an App Store work. Rejects,
   * with the reason for the model, while the App's own conversation is still working.
   */
  onManageApp?: (app: AppInfo, layer: AppRemoval) => Promise<void>
}
