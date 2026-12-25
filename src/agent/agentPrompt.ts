import type { AppInfo } from '../shared/types.ts'
import { appSystemPrompt, generalSubagentPrompt, generalSystemPrompt, subagentPrompt } from './prompts.ts'
import type { AgentRole } from './toolPolicy.ts'

/** The initial system prompt for one runtime: a bound App, a delegated child, or general chat. */
export function agentSystemPrompt(role: AgentRole, mode: 'app' | 'general', app?: AppInfo): string {
  if (role === 'app-subagent' && app) return `${subagentPrompt}\nCurrent App: "${app.name}" (id: ${app.id}).`
  if (role === 'general-subagent') return generalSubagentPrompt
  if (mode === 'general') return generalSystemPrompt
  if (app) return appPromptFor('', app.id, app.name)
  return appSystemPrompt
}

/** The App work prompt with the injected mini-App guide and optional App binding. */
export function appPromptFor(guide: string, appId?: string, appName = ''): string {
  const binding = appId
    ? `\nThis conversation is bound to App "${appName}" (id: ${appId}). Work only on this App.`
    : ''
  return `${appSystemPrompt}${guide}${binding}`
}
