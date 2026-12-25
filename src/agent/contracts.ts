import type { ChatMessage, AppInfo, TodoItem, TokenUsage, WorkStep } from '../shared/types'
import type { DevelopmentModel } from '../shared/development'
import type { ModelMessage } from './context'

/** Status-literal contract shared by the runtime and the chat presentation. */
export const AGENT_ROUND_STATUS_PREFIX = 'Agent round '
export const AGENT_GENERATING_STATUS_SUFFIX = ': generating'
export const SUBAGENT_STATUS_PREFIX = 'Subagent: '
export const NETWORK_RETRY_STATUS_PREFIX = 'Network retry '

/** The runtime's truthful phase string for one model round. */
export function agentRoundStatus(round: number, phase: 'reasoning' | 'generating'): string {
  return `${AGENT_ROUND_STATUS_PREFIX}${round}: ${phase}`
}

/** Owner-scoped activity so parent and parallel subagent runtimes cannot overwrite each other's
 *  status; a retry stays visible until its own token ends or its owner ends. */
export type AgentActivity =
  | { owner: string; subagent: boolean; kind: 'status'; text: string }
  | { owner: string; subagent: boolean; kind: 'retry'; retryId: string; text: string }
  | { owner: string; subagent: boolean; kind: 'retryEnd'; retryId: string }
  | { owner: string; subagent: boolean; kind: 'end' }
/** Per-agent lifecycle, actual model and own usage for the Development App, scoped by runtime owner. */
export type AgentTelemetryEvent =
  | { owner: string; kind: 'queued'; task: string }
  | { owner: string; subagent: boolean; kind: 'start'; startedAt: number; task?: string }
  | { owner: string; subagent: boolean; kind: 'model'; model: DevelopmentModel }
  | { owner: string; subagent: boolean; kind: 'usage'; usage: TokenUsage }
  | { owner: string; subagent: boolean; kind: 'end'; finishedAt: number; ok: boolean; error?: string }

export interface AgentEvent {
  id: string
  models?: ModelMessage[]
  ui?: Pick<ChatMessage, 'role' | 'text' | 'image' | 'durationMs' | 'usage' | 'appId' | 'failed'>
}

/** The two removable layers of an App: the installed release and the development project. */
export type AppLayer = 'uninstall' | 'project'
/** What a confirmation card is about; the screen picks its body and button text from it. */
export type ConfirmationKind = 'publish' | 'rollback' | AppLayer
/** Mailbox operation against one persistent App work session. */
export type WorkAction = 'start' | 'send' | 'status' | 'stop'
export interface WorkTodoSummary {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}
/** Immediate mailbox state; completion is delivered separately as an asynchronous report. */
export interface WorkSessionResult {
  accepted?: boolean
  status: 'running' | 'queued' | 'idle' | 'stopped'
  appId?: string
  app?: string
  queued?: number
  report?: string
  todos?: WorkTodoSummary[]
}

export interface AgentHooks {
  onActivity: (activity: AgentActivity) => void
  /** One runtime's own lifecycle, model and usage; never mixes siblings or the task total. */
  onAgent?: (event: AgentTelemetryEvent) => void
  /** A compaction archived this many earlier model messages; the chat shows a divider for it. */
  onCompacted?: (archivedMessages: number) => void
  /** Assistant text accumulated so far while the response streams in; not persisted. */
  onDelta?: (text: string) => void
  /** Reasoning text accumulated so far in the running model round; `subagent` while a delegate thinks. */
  onReasoning?: (text: string, subagent: boolean) => void
  /** A step of the run's development process, announced as it starts and again once it has ended. */
  onStep?: (step: WorkStep) => void
  /** Live accumulated token/cache/cost usage after each reported model round or tool fee. */
  onUsage?: (usage: TokenUsage) => void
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
  /** Removes an approved layer; rejects while the App's own conversation is still working. */
  onManageApp?: (app: AppInfo, layer: AppLayer) => Promise<void>
  /** Rejects snapshot/rollback work while the App's asynchronous session is running. */
  assertAppIdle?: (app: AppInfo) => void
}
