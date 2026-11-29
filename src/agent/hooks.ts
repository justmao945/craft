import type { Gift } from '../types'

/** The two removable layers of a Gift: the installed release and the development project. */
export type GiftLayer = 'uninstall' | 'project'
/** What a confirmation card is about; the screen picks its body and button text from it. */
export type ConfirmationKind = 'publish' | GiftLayer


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
   * (its conversation is on show and Craft is in front). Rejects to end the run when the user
   * stopped it meanwhile.
   */
  beforePreview?: () => Promise<void>
  /** The home chat handed a request to a Gift; resolves false while that conversation is busy. */
  onStartGift?: (brief: string, gift: Gift | undefined) => Promise<boolean>
  /** A Gift was opened for the user; the home chat shows it as a card. */
  onWorkOpened?: (gift: Gift) => void
  /**
   * Removes a layer of a Gift the user approved. Rejects, with the reason for the model, while the
   * Gift's own conversation is still working.
   */
  onManageGift?: (gift: Gift, layer: GiftLayer) => Promise<void>
}
