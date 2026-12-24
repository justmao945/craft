import { AGENT_GENERATING_STATUS_SUFFIX, AGENT_ROUND_STATUS_PREFIX, NETWORK_RETRY_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX } from '../agent/contracts.ts'
import { COMPACTION_STATUS } from '../agent/context.ts'
import { isMessageKey } from '../shared/i18n.ts'
import type { Translator } from '../shared/i18n.ts'

/** A live agent status as text the user reads, including subagent, compaction and network retry states. */
export function statusText(status: string, t: Translator): string {
  const subagent = status.startsWith(SUBAGENT_STATUS_PREFIX)
  const base = subagent ? status.slice(SUBAGENT_STATUS_PREFIX.length) : status
  const [attempt, total] = base.startsWith(NETWORK_RETRY_STATUS_PREFIX) ? base.slice(NETWORK_RETRY_STATUS_PREFIX.length).split('/') : []
  const key = `status.${base}`
  return (subagent ? t('status.subagent') : '') + (
    base.startsWith(AGENT_ROUND_STATUS_PREFIX)
      ? t(base.endsWith(AGENT_GENERATING_STATUS_SUFFIX) ? 'status.generating' : 'status.working')
      : attempt !== undefined ? t('status.retrying', { attempt, total })
        : base === COMPACTION_STATUS ? t('status.compacting')
          : isMessageKey(key) ? t(key) : base)
}
