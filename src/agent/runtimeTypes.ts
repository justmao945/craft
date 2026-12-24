import type { BuildArtifact, TokenUsage } from '../shared/types'
import type { OutputRateAccumulator } from '../shared/outputRate'

/** Where a file tool reads and writes: an App's sources, or the assistant's general workspace. */
export interface FileTarget {
  /** The App whose sources are meant; absent for the general workspace. */
  appId?: string
  name: string
}

/** Explicit per-turn accounting shared by a parent and its children without mutable runtime fields. */
export interface TurnAccounting {
  usage: TokenUsage
  outputRate: OutputRateAccumulator
}

/** The latest successful build of one App, kept for publish validation. */
export interface BuildState {
  appId: string
  artifact: BuildArtifact
  sourcesHash: string
}
