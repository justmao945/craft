import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { agentRoundStatus, NETWORK_RETRY_STATUS_PREFIX, SUBAGENT_STATUS_PREFIX } from '../agent/contracts.ts'
import { COMPACTION_STATUS } from '../agent/context.ts'
import { translate } from '../shared/i18n.ts'
import type { MessageKey } from '../shared/i18n.ts'
import { statusText } from './statusText.ts'

const zh = (key: MessageKey, vars: Record<string, string | number> = {}) => translate('zh', key, vars)
const en = (key: MessageKey, vars: Record<string, string | number> = {}) => translate('en', key, vars)
const retry = (attempt: number, total: number) => `${NETWORK_RETRY_STATUS_PREFIX}${attempt}/${total}`

describe('live activity status text', () => {
  it('separates pre-output thinking from streaming generation and tool calls', () => {
    assert.equal(statusText(agentRoundStatus(1, 'reasoning'), zh), zh('status.working'))
    assert.equal(statusText(agentRoundStatus(1, 'generating'), zh), zh('status.generating'))
    assert.equal(statusText(agentRoundStatus(2, 'generating'), en), en('status.generating'))
    assert.equal(statusText(`${SUBAGENT_STATUS_PREFIX}${agentRoundStatus(1, 'generating')}`, zh),
      `${zh('status.subagent')}${zh('status.generating')}`)
    assert.equal(statusText('file', zh), zh('status.file'))
    assert.equal(statusText('build', en), en('status.build'))
    assert.equal(statusText(COMPACTION_STATUS, zh), zh('status.compacting'))
  })

  it('keeps real reconnect attempts visible and supports parent and subagent retries', () => {
    assert.equal(statusText(retry(2, 5), zh), zh('status.retrying', { attempt: '2', total: '5' }))
    assert.match(statusText(retry(2, 5), zh), /重连（2\/5）/)
    assert.equal(statusText(retry(1, 5), en), en('status.retrying', { attempt: '1', total: '5' }))
    assert.match(statusText(retry(1, 5), en), /reconnecting \(1\/5\)/)
    assert.equal(statusText(`${SUBAGENT_STATUS_PREFIX}${retry(3, 5)}`, en),
      `${en('status.subagent')}${en('status.retrying', { attempt: '3', total: '5' })}`)
    assert.equal(statusText('unknown-phase', zh), 'unknown-phase')
  })
})
