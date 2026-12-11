import { bridge } from './native'

/** State of the one shared source repository (Documents/Craft/gifts). */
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

/** The one big source repo: every Gift's sources, fetched from upstream and backed up to the selected repository. */
export const sourceRepo = {
  async sync(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.syncSourceRepo()).status) as SourceRepoStatus
  },
  async status(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.getSourceRepoStatus()).status) as SourceRepoStatus
  },
  async giftChanged(giftId: string, since?: string): Promise<boolean> {
    return (await bridge.store.getSourceRepoGiftChanged({ giftId, since })).changed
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

export interface GitHubAuthSession {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
  interval: number
}

export interface GitHubStatus {
  connected: boolean
  login?: string
  avatarUrl?: string
  repository?: string
  branch?: string
}

export interface GitHubRepository {
  fullName: string
  url: string
  private: boolean
  defaultBranch: string
  selected: boolean
}

export interface GitHubPollResult extends Partial<GitHubStatus> {
  status?: 'authorization_pending' | 'slow_down'
}

/** GitHub App device flow. Token exchange, refresh and git authentication stay in Android.
 *  The selected repository is a backup destination: only push, never pull. */
export const gitHub = {
  async start(): Promise<GitHubAuthSession> {
    return JSON.parse((await bridge.store.startGitHubAuth()).session) as GitHubAuthSession
  },
  async poll(): Promise<GitHubPollResult> {
    return JSON.parse((await bridge.store.pollGitHubAuth()).result) as GitHubPollResult
  },
  async cancel(): Promise<void> {
    await bridge.store.cancelGitHubAuth({})
  },
  async status(): Promise<GitHubStatus> {
    return JSON.parse((await bridge.store.getGitHubAuthStatus()).status) as GitHubStatus
  },
  async repositories(): Promise<GitHubRepository[]> {
    return JSON.parse((await bridge.store.listGitHubRepositories()).repositories) as GitHubRepository[]
  },
  async select(repository: string): Promise<GitHubStatus> {
    return JSON.parse((await bridge.store.selectGitHubRepository({ repository })).status) as GitHubStatus
  },
  async disconnect(): Promise<void> {
    await bridge.store.disconnectGitHub({})
  },
  async push(): Promise<SourceRepoStatus> {
    return JSON.parse((await bridge.store.pushSourceRepo({})).status) as SourceRepoStatus
  },
}
