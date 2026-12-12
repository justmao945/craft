import { bridge } from './native'

/** State of the one shared source repository (Documents/Craft/apps). */
export interface SourceRepoStatus {
  initialized: boolean
  head?: string
  upstream?: string
  origin?: string
  dirty: boolean
  changes: string[]
  ahead: number
  behind: number
  /** Present after sync: cloned / updated / up-to-date. */
  sync?: string
}

/** The one big source repo: every App's sources, fetched from upstream. */
export const sourceRepo = {
  async sync(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.syncSourceRepo()).status) as SourceRepoStatus
  },
  async status(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.getSourceRepoStatus()).status) as SourceRepoStatus
  },
  async appChanged(appId: string, since?: string): Promise<boolean> {
    return (await bridge.store.getSourceRepoAppChanged({ appId, since })).changed
  },
  async readFile(path: string): Promise<string> {
    return (await bridge.store.readSourceRepoFile({ path })).content
  },
  /** File paths under one upstream/master directory, or the whole tree; capped at 500. */
  async list(path?: string, limit?: number): Promise<string[]> {
    return (await bridge.store.listUpstreamFiles({ path, limit })).files
  },
  async files(directory: string): Promise<Record<string, string>> {
    return JSON.parse((await bridge.store.getSourceRepoFiles({ directory })).files) as Record<string, string>
  },
}
