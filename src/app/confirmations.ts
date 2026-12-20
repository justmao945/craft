import type { ConfirmationKind } from '../agent/contracts'

/** The confirmation card currently visible in the assistant chat. */
export interface Confirmation {
  id: string
  action: string
  kind: ConfirmationKind
  resolve: (approved: boolean) => void
}

/** The surface that displays one confirmation at a time. */
export interface ConfirmationView {
  current(): Confirmation | undefined
  setCurrent(value: Confirmation | undefined): void
  /** Brings the chat with the card to the front. */
  surface(): void
}

interface Pending<S> {
  id: string
  source: S
  action: string
  kind: ConfirmationKind
  resolve: (approved: boolean) => void
}

/**
 * FIFO confirmation requests shared by every conversation. Only the head is displayed; a request
 * from another session queues instead of overwriting the visible card. Cancelling a session
 * resolves only its own requests as declined.
 */
export class ConfirmationQueue<S extends object> {
  private readonly pending: Pending<S>[] = []
  private readonly counts = new Map<S, number>()
  private readonly view: ConfirmationView

  constructor(view: ConfirmationView) {
    this.view = view
  }

  request(source: S, action: string, kind: ConfirmationKind): Promise<boolean> {
    const { promise, resolve } = Promise.withResolvers<boolean>()
    this.pending.push({ id: crypto.randomUUID(), source, action, kind, resolve })
    this.counts.set(source, (this.counts.get(source) ?? 0) + 1)
    this.advance()
    return promise
  }

  resolveCurrent(approved: boolean): void {
    const head = this.pending[0]
    if (head) this.resolveHead(head.id, approved)
  }

  cancel(source: S): void {
    const cancelled: Pending<S>[] = []
    for (let index = this.pending.length - 1; index >= 0; index--) {
      if (this.pending[index].source === source) cancelled.push(...this.pending.splice(index, 1))
    }
    if (!cancelled.length) return
    this.decrement(source, cancelled.length)
    const current = this.view.current()
    if (current && cancelled.some((item) => item.id === current.id)) this.view.setCurrent(undefined)
    this.advance()
    for (const item of cancelled) item.resolve(false)
  }

  isWaiting(source: S): boolean {
    return (this.counts.get(source) ?? 0) > 0
  }

  private resolveHead(id: string, approved: boolean): void {
    const index = this.pending.findIndex((item) => item.id === id)
    if (index < 0) return
    const [request] = this.pending.splice(index, 1)
    this.decrement(request.source, 1)
    if (this.view.current()?.id === id) this.view.setCurrent(undefined)
    this.advance()
    request.resolve(approved)
  }

  private decrement(source: S, count: number): void {
    const left = (this.counts.get(source) ?? 0) - count
    if (left > 0) this.counts.set(source, left)
    else this.counts.delete(source)
  }

  private advance(): void {
    const head = this.pending[0]
    if (!head) {
      if (this.view.current()) this.view.setCurrent(undefined)
      return
    }
    if (this.view.current()?.id === head.id) return
    this.view.surface()
    this.view.setCurrent({
      id: head.id,
      action: head.action,
      kind: head.kind,
      resolve: (approved) => this.resolveHead(head.id, approved),
    })
  }
}
