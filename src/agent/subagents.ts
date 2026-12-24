/** Something spawned by a parent run that can be aborted and awaited. */
export interface AbortableSubagent {
  abort(): void
}

/**
 * Tracks one parent's active child runtimes. Each child owns its own context and abort controller;
 * finishing one child removes only its own entry, and aborting the parent reaches every live child.
 */
export class SubagentTracker<T extends AbortableSubagent> {
  private readonly active = new Map<T, { task: Promise<void> }>()

  get size(): number {
    return this.active.size
  }

  track(child: T, task: Promise<unknown>): Promise<unknown> {
    const record = { task: Promise.resolve() }
    record.task = task
      .then(() => undefined, () => undefined)
      .finally(() => {
        if (this.active.get(child) === record) this.active.delete(child)
      })
    this.active.set(child, record)
    return task
  }

  abortAll(): void {
    for (const child of this.active.keys()) child.abort()
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.active.values()].map((record) => record.task))
  }
}
