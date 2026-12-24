/** Process-wide keyed locks for shared resources: one App's background preview renderer and
 *  concurrent edits of the same file. Different keys still run in parallel. */
const chains = new Map<string, Promise<void>>()

export async function withKeyLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = chains.get(key) ?? Promise.resolve()
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  const current = previous.then(() => gate)
  chains.set(key, current)
  await previous
  try {
    return await task()
  } finally {
    release()
    if (chains.get(key) === current) chains.delete(key)
  }
}

/** Build and preview probes share one off-screen renderer per App, so they must serialize. */
export const appBuildLockKey = (appId: string): string => `app-build-preview:${appId}`

/** Concurrent edits to different files stay parallel; edits to the same file serialize. */
export const fileLockKey = (workspace: string, path: string): string => `file:${workspace}:${path}`
