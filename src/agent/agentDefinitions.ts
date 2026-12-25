import { appSystemPrompt, generalSubagentPrompt, generalSystemPrompt, subagentPrompt } from './prompts.ts'
import { generalSubagentTools, generalTools, projectTools, subagentTools, unboundTools } from './tools.ts'
import type { ToolList } from './providers/types.ts'

/** Dynamic context the runtime adds around the base prompt or tools. Shared with the Settings UI. */
export type AgentPromptNote =
  | 'persona'
  | 'developmentGuide'
  | 'appBinding'
  | 'availableTools'
  | 'todoPlan'

export interface AgentToolInfo {
  name: string
  description: string
}

export interface AgentVariant {
  /** Stable variant id interpreted by the Settings UI for its context label. */
  id: string
  /** Real system prompt, or a template whose placeholders are filled by the runtime. */
  prompt: string
  /** Additions or substitutions applied at run time; never a static stand-in for the final prompt. */
  notes: AgentPromptNote[]
  /** Tools offered to the model for this variant, derived from the runtime tool catalog. */
  tools: AgentToolInfo[]
}

export interface AgentDefinition {
  purpose: 'chat' | 'development' | 'subagent'
  variants: AgentVariant[]
}

export interface AgentDefinitionsSnapshot {
  agents: AgentDefinition[]
}

/** A concise description derived from the model-facing tool schema; no second tool list. */
function conciseToolDescription(description: string): string {
  const text = description.trim().replace(/\s+/g, ' ')
  const sentences = text.match(/[^.!?]+[.!?]*/g)?.map((sentence) => sentence.trim()).filter(Boolean) ?? [text]
  let summary = sentences[0] ?? text
  if (summary.length < 32 && sentences[1]) summary = `${summary} ${sentences[1]}`
  return summary
}

function toolInfo(tools: ToolList): AgentToolInfo[] {
  return tools.map((tool) => ({
    name: tool.function.name,
    description: conciseToolDescription(tool.function.description),
  }))
}

const runtimeNotes: AgentPromptNote[] = ['availableTools', 'todoPlan']

/**
 * Read-only prompt and tool metadata for the JS runtimes (chat, development, subagents).
 * Native scheduled-task definitions are added by SettingsCapability from ScheduledAgentProtocol.
 */
export function agentDefinitionsSnapshot(): AgentDefinitionsSnapshot {
  return {
    agents: [
      {
        purpose: 'chat',
        variants: [{
          id: 'default',
          prompt: generalSystemPrompt,
          notes: ['persona', ...runtimeNotes],
          tools: toolInfo(generalTools),
        }],
      },
      {
        purpose: 'development',
        variants: [
          {
            id: 'unbound',
            prompt: appSystemPrompt,
            notes: ['developmentGuide', ...runtimeNotes],
            tools: toolInfo(unboundTools),
          },
          {
            id: 'bound',
            prompt: appSystemPrompt,
            notes: ['developmentGuide', 'appBinding', ...runtimeNotes],
            tools: toolInfo(projectTools),
          },
        ],
      },
      {
        purpose: 'subagent',
        variants: [
          {
            id: 'app',
            prompt: subagentPrompt,
            notes: ['appBinding', ...runtimeNotes],
            tools: toolInfo(subagentTools),
          },
          {
            id: 'general',
            prompt: generalSubagentPrompt,
            notes: [...runtimeNotes],
            tools: toolInfo(generalSubagentTools),
          },
        ],
      },
    ],
  }
}
