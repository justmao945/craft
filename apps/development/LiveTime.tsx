import { memo, useSyncExternalStore } from 'react'
import { elapsedValue, type ElapsedTiming } from './metrics'

let current = Date.now()
let timer: number | undefined
const listeners = new Set<() => void>()

function tick(): void {
  current = Date.now()
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      console.error('clock listener failed', error)
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (timer === undefined) {
    current = Date.now()
    timer = window.setInterval(tick, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== undefined) {
      window.clearInterval(timer)
      timer = undefined
    }
  }
}

function getNow(): number {
  return current
}

function RunningElapsed({ startedAt }: { startedAt: number }) {
  const now = useSyncExternalStore(subscribe, getNow, getNow)
  return <>{elapsedValue({ startedAt, ticking: true }, now)}</>
}

/** Only running elapsed values subscribe to the shared one-second clock; finished values are static. */
export const ElapsedText = memo(function ElapsedText({ timing }: { timing: ElapsedTiming }) {
  if (timing.ticking) return <RunningElapsed startedAt={timing.startedAt} />
  return <>{elapsedValue(timing)}</>
})
