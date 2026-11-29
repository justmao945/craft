import type { Gift } from '../types'

/** The two removable layers of a Gift: the installed release and the development project. */
export type GiftLayer = 'uninstall' | 'project'
/** A whole Gift goes too when a Square work is removed. */
export type GiftRemoval = GiftLayer | 'all'
/** What a confirmation card is about; the screen picks its body and button text from it. */
export type ConfirmationKind = 'publish' | GiftRemoval
/** Mailbox operation against one persistent Gift work session. */
export type WorkAction = 'start' | 'send' | 'status' | 'stop'
/** Immediate mailbox state; completion is delivered separately as an asynchronous report. */
export interface WorkSessionResult {
  accepted?: boolean
  status: 'running' | 'queued' | 'idle' | 'stopped'
  giftId?: string
  gift?: string
  queued?: number
  report?: string
}

export interface AgentHooks {
  onStatus: (text: string) => void
  /** Assistant text accumulated so far while the response streams in; not persisted. */
  onDelta?: (text: string) => void
  onAssistant: (text: string) => void
  onGiftsChanged: () => Promise<void>
  onGiftSelected: (app: Gift) => void
  /** Asks the user to approve a destructive step; resolves false when declined. */
  confirm: (action: string, kind: ConfirmationKind) => Promise<boolean>
  /** Full JSONL transcript after each run; host persists it per project. */
  onContext?: (jsonl: string) => Promise<void>
  /** Raw JSONL of messages dropped by a compaction, archived as a new file. */
  onArchive?: (jsonl: string) => Promise<void>
  /**
   * Runs before a preview is opened or used, and resolves once the preview may take the screen
   * (its conversation is on show, or a background work session has Craft in front). Rejects to end
   * the run when the user stopped it meanwhile.
   */
  beforePreview?: () => Promise<void>
  /** Mailbox operations against persistent Gift sessions; start/send return without waiting for completion. */
  onWork?: (action: WorkAction, brief: string | undefined, gift: Gift | undefined) => Promise<WorkSessionResult>
  /** A Gift was opened for the user; the home chat shows it as a card. */
  onWorkOpened?: (gift: Gift) => void
  /**
   * Removes a layer of a Gift the user approved, or the whole Gift for a Square work. Rejects,
   * with the reason for the model, while the Gift's own conversation is still working.
   */
  onManageGift?: (gift: Gift, layer: GiftRemoval) => Promise<void>
}
