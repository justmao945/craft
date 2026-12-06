import { App as CapacitorApp } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { ArrowDownToLine, ArrowUpToLine, Check, Copy, ExternalLink, GitFork, LoaderCircle, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { gitHub } from '../native'
import type { GitHubAuthSession, GitHubRepository, GitHubStatus } from '../native'
import type { Translator } from '../i18n'
import { PageBack, PageHeader } from './PageHeader'

const APP_INSTALL_URL = 'https://github.com/apps/craft-gifts/installations/new'

/** GitHub App device authorization and the user's selected source repository. */
export function GitHubPage({ onBack, onPulled, t }: {
  onBack: () => void
  onPulled: () => Promise<void>
  t: Translator
}) {
  const [status, setStatus] = useState<GitHubStatus>()
  const [repositories, setRepositories] = useState<GitHubRepository[]>([])
  const [session, setSession] = useState<GitHubAuthSession>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    setBusy('load')
    setError('')
    try {
      const current = await gitHub.status()
      setStatus(current)
      setRepositories(current.connected ? await gitHub.repositories() : [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void gitHub.status().then(async (current) => {
      if (cancelled) return
      setStatus(current)
      if (current.connected) {
        const items = await gitHub.repositories()
        if (!cancelled) setRepositories(items)
      }
    }).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const listener = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive && !session) void load()
    })
    return () => { void listener.then((handle) => handle.remove()) }
  }, [load, session])

  useEffect(() => {
    if (!session) return
    let stopped = false
    let timeout = 0
    const schedule = (seconds: number) => {
      timeout = window.setTimeout(() => {
        void gitHub.poll().then(async (poll) => {
          if (stopped) return
          if (poll.connected) {
            setSession(undefined)
            await load()
            return
          }
          schedule(session.interval + (poll.status === 'slow_down' ? 5 : 0))
        }).catch((cause) => {
          if (stopped) return
          setSession(undefined)
          setError(cause instanceof Error ? cause.message : String(cause))
        })
      }, seconds * 1000)
    }
    schedule(session.interval)
    return () => {
      stopped = true
      window.clearTimeout(timeout)
      void gitHub.cancel().catch(() => {})
    }
  }, [session, load])

  const connect = async () => {
    setBusy('connect')
    setError('')
    setResult('')
    try {
      const started = await gitHub.start()
      setSession(started)
      setCopied(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const disconnect = async () => {
    setBusy('disconnect')
    setError('')
    try {
      setSession(undefined)
      await gitHub.disconnect()
      setStatus({ connected: false })
      setRepositories([])
      setResult('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const select = async (repository: string) => {
    if (!repository) return
    setBusy('repository')
    setError('')
    setResult('')
    try {
      const current = await gitHub.select(repository)
      setStatus(current)
      setRepositories((items) => items.map((item) => ({ ...item, selected: item.fullName === repository })))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const synchronize = async (action: 'pull' | 'push') => {
    setBusy(action)
    setError('')
    setResult('')
    try {
      const sync = action === 'pull' ? await gitHub.pull() : await gitHub.push()
      if (action === 'pull') {
        if (sync.sync !== 'cloned' && sync.sync !== 'updated' && sync.sync !== 'up-to-date') {
          if (sync.sync === 'dirty' || sync.sync === 'conflicted' || sync.sync === 'diverged') setResult(t(`github.${sync.sync}`))
          return
        }
        await onPulled()
        setResult(t(`github.pull.${sync.sync === 'updated' || sync.sync === 'cloned' ? 'updated' : 'unchanged'}`))
      } else {
        setResult(t('github.pushed', { repository: status?.repository ?? '' }))
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const copyCode = async () => {
    if (!session) return
    try {
      await navigator.clipboard.writeText(session.userCode)
      setCopied(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return <main className="screen settings-page">
    <PageHeader title={t('github.title')} leading={<PageBack label={t('page.back')} onClick={onBack} />} />
    <div className="settings-page-content">
      <div className="settings-form">
        {!status && !error && <div className="settings-card github-loading"><LoaderCircle className="spin" size={20} />{t('github.loading')}</div>}

        {session && <section className="settings-group">
          <p className="settings-group-title">{t('github.connect')}</p>
          <div className="settings-card github-connect-card">
            <GitFork size={28} />
            <strong>{t('github.authorizeTitle')}</strong>
            <code className="github-device-code">{session.userCode}</code>
            <button className="github-secondary github-copy-code" type="button" onClick={() => void copyCode()}>
              {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? t('github.copied') : t('github.copyCode')}
            </button>
            <p>{t('github.codeHint')}</p>
            <button className="save-button" type="button" onClick={() => void Browser.open({ url: session.verificationUriComplete })}>
              {t('github.openAuthorization')}<ExternalLink size={17} />
            </button>
            <small className="github-waiting"><LoaderCircle className="spin" size={14} />{t('github.waiting')}</small>
          </div>
        </section>}

        {status && !status.connected && !session && <section className="settings-group">
          <p className="settings-group-title">GitHub</p>
          <div className="settings-card github-connect-card">
            <GitFork size={32} />
            <strong>{t('github.connectTitle')}</strong>
            <p>{t('github.connectHint')}</p>
            <button className="save-button" type="button" disabled={busy === 'connect'} onClick={() => void connect()}>
              {busy === 'connect' ? <LoaderCircle className="spin" size={18} /> : <GitFork size={18} />}{t('github.connect')}
            </button>
          </div>
        </section>}

        {status?.connected && !session && <>
          <section className="settings-group">
            <p className="settings-group-title">{t('github.account')}</p>
            <div className="settings-card github-account">
              <span className="drawer-icon tone-mint"><GitFork size={22} /></span>
              <div><strong>{status.login}</strong><small>{t('github.connected')}</small></div>
              <Check size={18} />
            </div>
          </section>
          <section className="settings-group">
            <p className="settings-group-title">{t('github.repository')}</p>
            <div className="settings-card">
              {repositories.length > 0 ? <label className="settings-field"><span>{t('github.repositoryHint')}</span>
                <div className="model-select-wrap github-repository-select">
                  <select className="model-select" value={status.repository ?? ''} disabled={!!busy} onChange={(event) => void select(event.target.value)}>
                    <option value="" disabled>{t('github.chooseRepository')}</option>
                    {repositories.map((repository) => <option key={repository.fullName} value={repository.fullName}>
                      {repository.fullName}{repository.private ? ` · ${t('github.private')}` : ''}
                    </option>)}
                  </select>
                </div>
              </label> : <div className="github-empty"><strong>{t('github.noRepositories')}</strong><p>{t('github.noRepositoriesHint')}</p></div>}
              <button className={repositories.length ? 'github-secondary github-manage' : 'save-button github-manage'} type="button" onClick={() => void Browser.open({ url: APP_INSTALL_URL })}>
                {t(repositories.length ? 'github.manageRepositories' : 'github.addRepository')}<ExternalLink size={15} />
              </button>
              <button className="github-secondary github-refresh" type="button" disabled={!!busy} onClick={() => void load()}>
                <RefreshCw className={busy === 'load' ? 'spin' : undefined} size={15} />{t('github.refreshRepositories')}
              </button>
              <div className="github-actions">
                <button type="button" disabled={!status.repository || !!busy} onClick={() => void synchronize('pull')}>
                  {busy === 'pull' ? <LoaderCircle className="spin" size={17} /> : <ArrowDownToLine size={17} />}{t('github.pull')}
                </button>
                <button type="button" disabled={!status.repository || !!busy} onClick={() => void synchronize('push')}>
                  {busy === 'push' ? <LoaderCircle className="spin" size={17} /> : <ArrowUpToLine size={17} />}{t('github.push')}
                </button>
              </div>
              <small className="github-branch">{status.repository ? `${status.repository} · ${status.branch}` : t('github.selectFirst')}</small>
            </div>
          </section>
          <button className="github-disconnect" type="button" disabled={!!busy} onClick={() => void disconnect()}>{t('github.disconnect')}</button>
        </>}

        {(busy === 'load' || busy === 'repository') && <div className="github-loading"><LoaderCircle className="spin" size={17} />{t('github.loading')}</div>}
        {result && <p className="github-result" role="status"><Check size={16} />{result}</p>}
        {error && <p className="storage-error github-error" role="alert">{error}</p>}
        {error && !status && <button className="github-secondary" type="button" onClick={() => void load()}>{t('github.retry')}</button>}
      </div>
    </div>
  </main>
}
