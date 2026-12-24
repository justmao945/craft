import type { AgentActivity } from '../agent/contracts.ts'

interface OwnerActivity {
  subagent: boolean
  normal: string
  normalOrder: number
  retry?: { id: string; text: string; order: number }
}

/** Aggregates parent/subagent runtimes' activity without letting one owner's status or retry
 *  clear another's. An active retry always stays visible; only its own token or owner end removes
 *  it. A parent waiting on `delegate` shows the latest subagent activity instead of a dead label. */
export class ActivityStatus {
  private readonly owners = new Map<string, OwnerActivity>()
  private order = 0

  apply(event: AgentActivity): void {
    if (event.kind === 'end') {
      if (!event.subagent) this.owners.clear()
      else this.owners.delete(event.owner)
      return
    }
    const existing = this.owners.get(event.owner)
    const owner: OwnerActivity = existing ?? { subagent: event.subagent, normal: '', normalOrder: 0 }
    owner.subagent = event.subagent
    this.owners.set(event.owner, owner)
    if (event.kind === 'status') {
      owner.normal = event.text
      owner.normalOrder = ++this.order
    } else if (event.kind === 'retry') {
      // A later attempt of the same retry keeps its place so counters do not jump between owners.
      owner.retry = owner.retry?.id === event.retryId
        ? { ...owner.retry, text: event.text }
        : { id: event.retryId, text: event.text, order: ++this.order }
    } else if (owner.retry?.id === event.retryId) {
      delete owner.retry
    }
  }

  get text(): string {
    const active = [...this.owners.values()]
    const retries = active.flatMap((owner) => owner.retry ? [{ owner, retry: owner.retry }] : [])
    if (retries.length) {
      retries.sort((a, b) => Number(a.owner.subagent) - Number(b.owner.subagent) || a.retry.order - b.retry.order)
      return retries[0].retry.text
    }
    const parents = active.filter((owner) => !owner.subagent && owner.normal).sort((a, b) => b.normalOrder - a.normalOrder)
    const children = active.filter((owner) => owner.subagent && owner.normal).sort((a, b) => b.normalOrder - a.normalOrder)
    const parent = parents[0]
    if (parent && parent.normal !== 'delegate') return parent.normal
    return children[0]?.normal ?? parent?.normal ?? ''
  }

  clear(): void {
    this.owners.clear()
    this.order = 0
  }
}
