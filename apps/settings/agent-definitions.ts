import { settings } from '@craft/sdk'
import type { AgentDefinition, AgentPromptNote, AgentToolInfo, AgentVariant, ModelPurpose } from '@craft/sdk'
import { MODEL_PURPOSES, asRecord, isPurpose } from './model-config'
import { LABELS, zh } from './data'

const PROMPT_NOTES: readonly AgentPromptNote[] = [
  'persona',
  'developmentGuide',
  'appBinding',
  'availableTools',
  'todoPlan',
  'scheduleTime',
  'scheduleBrief',
]

const normalizeTool = (value: unknown): AgentToolInfo | null => {
  if (!asRecord(value) || typeof value.name !== 'string' || !value.name.trim()) return null
  return {
    name: value.name.trim(),
    description: typeof value.description === 'string' ? value.description.trim() : '',
  }
}

const normalizeVariant = (value: unknown): AgentVariant | null => {
  if (!asRecord(value) || typeof value.id !== 'string' || !value.id.trim() || typeof value.prompt !== 'string') return null
  const notes = Array.isArray(value.notes)
    ? value.notes.filter((note): note is AgentPromptNote => typeof note === 'string' && (PROMPT_NOTES as string[]).includes(note))
    : []
  const tools = Array.isArray(value.tools)
    ? value.tools.map(normalizeTool).filter((tool): tool is AgentToolInfo => tool !== null)
    : []
  return { id: value.id.trim(), prompt: value.prompt, notes, tools }
}

/** Validates the host/native snapshot without trusting incidental fields or keys. */
export function normalizeAgentDefinitions(value: unknown): AgentDefinition[] | null {
  if (!asRecord(value) || !Array.isArray(value.agents)) return null
  const agents: AgentDefinition[] = []
  for (const raw of value.agents) {
    if (!asRecord(raw) || !isPurpose(raw.purpose) || !Array.isArray(raw.variants)) continue
    const variants = raw.variants.map(normalizeVariant).filter((variant): variant is AgentVariant => variant !== null)
    if (variants.length === 0) continue
    agents.push({ purpose: raw.purpose, variants })
  }
  return agents
}

export function loadAgentDefinitions(): { definitions: AgentDefinition[]; definitionsFallback: boolean } {
  try {
    const definitions = normalizeAgentDefinitions(settings.agents())
    if (definitions) {
      const complete = MODEL_PURPOSES.every((purpose) =>
        definitions.some((agent) => agent.purpose === purpose && agent.variants.length > 0))
      return { definitions, definitionsFallback: !complete }
    }
  } catch {
    // Older hosts may not expose the definitions action yet; render an explicit unavailable state.
  }
  return { definitions: [], definitionsFallback: true }
}

export function definitionFor(definitions: AgentDefinition[], purpose: ModelPurpose): AgentDefinition | undefined {
  return definitions.find((agent) => agent.purpose === purpose)
}

export function variantTitle(purpose: ModelPurpose, id: string): string {
  if (purpose === 'development' && id === 'unbound') return zh ? '新建应用（未绑定）' : 'New App (unbound)'
  if (purpose === 'development' && id === 'bound') return zh ? '已绑定应用' : 'Bound App'
  if (purpose === 'subagent' && id === 'app') return zh ? '应用开发子代理' : 'App subagent'
  if (purpose === 'subagent' && id === 'general') return zh ? '聊天子代理' : 'Assistant subagent'
  if (purpose === 'subagent' && id === 'scheduled') return zh ? '定时任务子代理' : 'Scheduled task subagent'
  return ''
}

export function variantHint(purpose: ModelPurpose, id: string): string {
  if (purpose === 'development' && id === 'unbound') {
    return zh
      ? '尚未绑定应用的开发会话；只提供 app 工具，创建应用后切换到已绑定状态。'
      : 'A development session before an App is bound; offers only app and switches once bound.'
  }
  if (purpose === 'development' && id === 'bound') {
    return zh
      ? '已绑定应用的开发会话；可编辑源码、构建、预览和发布。'
      : 'A development session bound to an App; edits source, builds, previews and publishes.'
  }
  if (purpose === 'subagent' && id === 'app') {
    return zh
      ? '由应用开发任务委派，共享该应用的源码工作区。'
      : 'Delegated from an App work session and shares that App workspace.'
  }
  if (purpose === 'subagent' && id === 'general') {
    return zh
      ? '由聊天助手委派，只使用助手的私有工作区。'
      : 'Delegated from assistant chat and uses only the assistant private workspace.'
  }
  if (purpose === 'subagent' && id === 'scheduled') {
    return zh
      ? '由定时任务父代理委派；没有可用工具，也不能继续委派。'
      : 'Delegated by a scheduled task parent; has no tools and cannot delegate further.'
  }
  return ''
}

export function promptNoteText(note: AgentPromptNote): string {
  switch (note) {
    case 'persona':
      return zh
        ? '运行时会在提示词末尾追加当前人设的语气块（由记忆工具维护，此处不展示具体内容）。'
        : 'At run time the current persona tone block is appended (maintained by the memory tool; its text is not shown here).'
    case 'developmentGuide':
      return zh
        ? '运行时还会追加公开的 App 开发指南与 @craft/sdk 类型声明；完整内容不在此处展开。'
        : 'The public App development guide and @craft/sdk declarations are appended at run time; the full text is not copied here.'
    case 'appBinding':
      return zh
        ? '绑定应用后，运行时还会追加当前 App 的名称与 id 上下文行。'
        : 'For a bound App, the runtime also appends a line with the current App name and id.'
    case 'availableTools':
      return zh
        ? '每次请求会在系统提示词末尾附加由下方工具列表生成的 <available_tools> 清单。'
        : 'Each request appends an <available_tools> manifest generated from the tool list shown below.'
    case 'todoPlan':
      return zh
        ? '存在任务计划时，运行时会将当前计划块附加到请求末尾。'
        : 'When a task plan exists, the runtime appends the current plan block to the request.'
    case 'scheduleTime':
      return zh
        ? '运行时会把占位符替换为设备本地日期时间与时区。'
        : 'At run time the placeholders are replaced with the device local date-time and timezone.'
    case 'scheduleBrief':
      return zh
        ? '任务保存的 brief 会在运行时作为单独的用户消息发送，不在系统提示词中。'
        : "The task's saved brief is sent separately as the user message at run time, not inside this prompt."
  }
}

export function promptTitle(notes: AgentPromptNote[]): string {
  if (notes.includes('scheduleTime')) {
    return zh ? '系统提示词模板' : 'System prompt template'
  }
  return LABELS.agentPrompt
}
