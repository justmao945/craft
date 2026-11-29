import { z } from 'zod'
import type { ToolList } from './modelClient'

export type ToolArguments = Record<string, unknown>
export const ToolArgumentsSchema = z.record(z.string(), z.unknown())

export function stringArgument(args: ToolArguments, key: string, allowEmpty = false): string {
  const value = args[key]
  if (typeof value !== 'string' || (!allowEmpty && !value)) {
    throw new Error(`Tool argument ${key} must be a string`)
  }
  return value
}

export function optionalString(args: ToolArguments, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' && value ? value : undefined
}

export function optionalNumber(args: ToolArguments, key: string): number | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    throw new Error(`Tool argument ${key} must be a positive number`)
  }
  return value
}


const giftArgument = { type: 'string', description: 'Gift id or exact name, as list_gifts shows' }
const workspaceRule = 'Workspace: the Gift named in gift, else the general workspace (assistant conversation) or the current Gift (Gift conversation).'

const toolDefinitions = [
  { name: 'create_gift', description: 'Create a new Gift (feature module) with an empty source workspace. A Gift conversation binds itself to it, once; the assistant conversation creates it unbound, to be named in gift by the tools that follow.', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'list_gifts', description: "List the user's Gifts (tools built in Craft) with id, name, build status and whether a development project (sources) exists", parameters: { type: 'object', properties: {} } },
  { name: 'open_gift', description: 'Open a Gift for the user: its published build, else the draft. gift is the id or the exact name from list_gifts; a Gift conversation opens its own Gift when omitted.', parameters: { type: 'object', properties: { gift: giftArgument } } },
  { name: 'list_square_works', description: 'List the bundled Square works with id, localized name, description, author, latest version, installation state and Gift id', parameters: { type: 'object', properties: {} } },
  { name: 'install_square_work', description: 'Install a Square work as a Gift. work is its id from list_square_works; an installed release is reused and a kept project is republished.', parameters: { type: 'object', properties: { work: { type: 'string' } }, required: ['work'] } },
  { name: 'uninstall_square_work', description: 'Remove an installed Square work and its whole Gift after user confirmation. work is its id from list_square_works.', parameters: { type: 'object', properties: { work: { type: 'string' } }, required: ['work'] } },
  { name: 'start_gift', description: 'Run a request in a Gift\'s persistent work session and wait for its final report. The session keeps its context across requests; a new Gift is created when gift is omitted, else gift resumes the named Gift from list_gifts. brief is self-contained and in the user\'s language. Publishing confirmations appear in the assistant.', parameters: { type: 'object', properties: { brief: { type: 'string' }, gift: giftArgument }, required: ['brief'] } },
  { name: 'uninstall_gift', description: "Remove a Gift's installed build after user confirmation; its development project stays. gift is the id or the exact name from list_gifts.", parameters: { type: 'object', properties: { gift: giftArgument }, required: ['gift'] } },
  { name: 'delete_gift_project', description: "Delete a Gift's development project (sources, chat, history) after user confirmation; an installed build keeps running. gift is the id or the exact name from list_gifts.", parameters: { type: 'object', properties: { gift: giftArgument }, required: ['gift'] } },
  { name: 'list_files', description: `List files in a workspace. ${workspaceRule}`, parameters: { type: 'object', properties: { gift: giftArgument } } },
  { name: 'read_file', description: `Read a workspace file. Use offset/limit (1-based line numbers) to page through large files. ${workspaceRule}`, parameters: { type: 'object', properties: { path: { type: 'string' }, gift: giftArgument, offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 } }, required: ['path'] } },
  { name: 'write_file', description: `Create or completely replace a workspace file. ${workspaceRule}`, parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, gift: giftArgument }, required: ['path', 'content'] } },
  { name: 'edit_file', description: `Replace an exact string in a workspace file. old_string must match exactly once unless replace_all is true. Prefer this over write_file for targeted changes. ${workspaceRule}`, parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' }, gift: giftArgument }, required: ['path', 'old_string', 'new_string'] } },
  { name: 'build_gift', description: "Compile a Gift's multi-file TSX project, save a draft and open its real preview. In the assistant conversation gift names the Gift; a Gift conversation builds its own.", parameters: { type: 'object', properties: { gift: giftArgument } } },
  { name: 'inspect_preview', description: 'Read the rendered app semantic UI tree', parameters: { type: 'object', properties: {} } },
  { name: 'screenshot_preview', description: 'Capture the actual native preview screen for visual inspection', parameters: { type: 'object', properties: {} } },
  { name: 'click_preview', description: 'Click a preview control by testId or visible text', parameters: { type: 'object', properties: { testId: { type: 'string' }, text: { type: 'string' } } } },
  { name: 'input_preview', description: 'Enter text into a preview input by testId or label', parameters: { type: 'object', properties: { testId: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' } }, required: ['value'] } },
  { name: 'preview_logs', description: 'Read preview console messages and runtime errors', parameters: { type: 'object', properties: {} } },
  { name: 'list_context_archives', description: 'List archived pre-compaction transcripts (full-fidelity JSONL) for this project', parameters: { type: 'object', properties: {} } },
  { name: 'read_context_archive', description: 'Recover earlier conversation/tool detail from a compaction archive. Lines are JSONL messages; use offset/limit to page.', parameters: { type: 'object', properties: { file: { type: 'string' }, offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 } }, required: ['file'] } },
  { name: 'delegate_task', description: 'Delegate a focused implementation or verification subtask to a subagent with its own context. The subagent shares the Gift\'s project but cannot publish or delegate. In the assistant conversation gift names the Gift; a Gift conversation delegates on its own.', parameters: { type: 'object', properties: { task: { type: 'string' }, gift: giftArgument }, required: ['task'] } },
  { name: 'publish_gift', description: 'Snapshot and publish the tested draft after user confirmation. In the assistant conversation gift names the Gift that was just built; a Gift conversation publishes its own.', parameters: { type: 'object', properties: { message: { type: 'string' }, gift: giftArgument }, required: ['message'] } },
  { name: 'web_search', description: 'Search the web (DeepSeek Search API) for current facts, news or references. Returns titles, urls, snippets and model-oriented summaries; need_content also returns capped page text.', parameters: { type: 'object', properties: { query: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 10 }, need_content: { type: 'boolean' } }, required: ['query'] } },
  { name: 'read_url', description: 'Read one web page as Markdown (DeepSeek Fetch API): a URL the user sent, or a search result that needs its full text.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
] as const

/** The wire form sent to the provider: every tool, function calling. */
export const tools: ToolList = toolDefinitions.map((definition) => ({ type: 'function', function: definition }))

const PREVIEW_TOOL_NAMES = ['list_files', 'read_file', 'write_file', 'edit_file', 'build_gift', 'inspect_preview', 'screenshot_preview', 'click_preview', 'input_preview', 'preview_logs']
const ARCHIVE_TOOL_NAMES = ['list_context_archives', 'read_context_archive']
const WEB_TOOL_NAMES = ['web_search', 'read_url']
/** A Gift's own conversation: only tools for developing and verifying its current project. */
const GIFT_TOOL_NAMES = [...PREVIEW_TOOL_NAMES, ...ARCHIVE_TOOL_NAMES, 'delegate_task', 'publish_gift', ...WEB_TOOL_NAMES]
const SUBAGENT_TOOL_NAMES = [...PREVIEW_TOOL_NAMES, ...ARCHIVE_TOOL_NAMES, ...WEB_TOOL_NAMES]

function toolsNamed(names: readonly string[]): ToolList {
  return tools.filter((tool) => names.includes(tool.function.name))
}

/** The same tools without their `gift` argument, for agents that act on one fixed Gift. */
function withoutGiftArgument(list: ToolList): ToolList {
  return list.map((tool) => {
    const parameters = { ...(tool.function.parameters as Record<string, unknown>) }
    const properties = { ...(parameters.properties as Record<string, unknown>) }
    delete properties.gift
    return { type: 'function', function: { ...tool.function, parameters: { ...parameters, properties } } }
  })
}

export const unboundTools = toolsNamed(['create_gift'])
/** The assistant conversation has every tool; the Gift-scoped ones name their target in `gift`. */
export const generalTools: ToolList = tools
export const projectTools = withoutGiftArgument(toolsNamed(GIFT_TOOL_NAMES))
export const subagentTools = withoutGiftArgument(toolsNamed(SUBAGENT_TOOL_NAMES))
