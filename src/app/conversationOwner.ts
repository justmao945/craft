import type { AppLayer, ConfirmationKind, WorkAction, WorkSessionResult } from '../agent/contracts'
import type { AppInfo } from '../shared/types'
import type { Conversation } from './conversation'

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
