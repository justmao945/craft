import type { ToolList } from './providers/types'
import { appToolNames, generalSubagentToolNames, generalToolNames, subagentToolNames } from './tools.ts'

/** Who is executing a tool call: the main App or general agent, or one of their subagents. */
export type AgentRole = 'general' | 'app' | 'general-subagent' | 'app-subagent'
export type SubagentRole = 'general-subagent' | 'app-subagent'

const roleToolNames: Record<AgentRole, readonly string[]> = {
  general: generalToolNames,
  app: appToolNames,
  'general-subagent': generalSubagentToolNames,
  'app-subagent': subagentToolNames,
}

export function isSubagentRole(role: AgentRole): role is SubagentRole {
  return role === 'general-subagent' || role === 'app-subagent'
}

/** Work sessions belong only to the assistant root; neither App work nor any subagent may use them. */
export function canUseWork(role: AgentRole): boolean {
  return role === 'general'
}

/** Only a parent session may spawn a child; children never recurse into delegate. */
export function canDelegate(role: AgentRole): boolean {
  return role === 'general' || role === 'app'
}

/** Why `name` may not run this round, or undefined when both the role and offered tools allow it. */
export function toolDenialReason(role: AgentRole, roundTools: ToolList, name: string): string | undefined {
  if (!roleToolNames[role].includes(name)) return `Tool "${name}" is not allowed for ${role}`
  if (!roundTools.some((tool) => tool.function.name === name)) return `Tool "${name}" is not available in this round`
  return undefined
}

/** Central gate for every tool call, checked against both the role allowlist and the round's tools. */
export function assertToolAllowed(role: AgentRole, roundTools: ToolList, name: string): void {
  const reason = toolDenialReason(role, roundTools, name)
  if (reason) throw new Error(reason)
}

export function assertWorkAllowed(role: AgentRole): void {
  if (!canUseWork(role)) throw new Error('Work sessions are only available to the assistant')
}

export function assertDelegateAllowed(role: AgentRole): void {
  if (!canDelegate(role)) throw new Error('Subagents cannot delegate further')
}
