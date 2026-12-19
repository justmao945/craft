import type { WorkStep } from '../shared/types'
import type { ToolArguments } from './tools'

/** Receives each step of a run's development process as it starts and again once it has ended. */
export type StepSink = (step: WorkStep) => void

type StepStart = Omit<WorkStep, 'id' | 'at' | 'doneAt' | 'ok' | 'result' | 'reasoning'>

/** A tool result kept for the Development App feed; whole files and page dumps are cut to this. */
const RESULT_LIMIT = 4000

/** Announces a step that begins now; the returned record is completed with `endStep`. */
export function startStep(record: StepSink, step: StepStart): WorkStep {
  const started: WorkStep = { id: crypto.randomUUID(), at: Date.now(), ...step }
  record(started)
  return started
}

/** Completes a step: when it ended and, for a tool call, what it was given and what came back. */
export function endStep(record: StepSink, step: WorkStep, args?: ToolArguments, output?: unknown): void {
  // Tools report a failure as a value, { ok: false, error }, which keeps its text as the result.
  const failed = !!output && typeof output === 'object' && 'ok' in output && output.ok === false
  record({
    ...step, args, doneAt: Date.now(),
    ok: output === undefined ? undefined : !failed,
    result: output === undefined ? undefined : JSON.stringify(output).slice(0, RESULT_LIMIT),
  })
}
