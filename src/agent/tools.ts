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

const giftArgument = { type: 'string', description: 'Gift id or exact name, as gift list shows' }
const actions = (values: readonly string[], description: string) => ({ type: 'string', enum: values, description })
const emptyParameters = { type: 'object', properties: {} }

const giftDefinition = {
  name: 'gift',
  description: 'Manage Gifts. list: inspect builds/projects. create: make an empty Gift (normally use work start instead). open: run its release or draft. remove: remove its release or development project after confirmation; layer is release or project.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'create', 'open', 'remove'], 'Operation'),
    gift: giftArgument, name: { type: 'string' }, layer: { type: 'string', enum: ['release', 'project'] },
  }, required: ['action'] },
}
const workDefinition = {
  name: 'work',
  description: 'Talk to persistent Gift work sessions asynchronously. start: create a Gift when gift is omitted, or resume the named Gift; send: queue a follow-up for a running/idle session; status: inspect current/queued work and its latest report; stop: stop it and clear its queue. start/send return immediately and address the durable session by Gift id. Completion reports arrive in the assistant conversation automatically.',
  parameters: { type: 'object', properties: {
    action: actions(['start', 'send', 'status', 'stop'], 'Mailbox operation'),
    gift: giftArgument, brief: { type: 'string', description: 'Self-contained request in the user language' },
  }, required: ['action'] },
}
const squareDefinition = {
  name: 'square',
  description: 'Manage bundled Square works. list: discover works and installation state. install: install/reuse a work as a Gift. remove: remove the installed Square Gift, project, sessions and history after confirmation. work is the id or localized name from list.',
  parameters: { type: 'object', properties: { action: actions(['list', 'install', 'remove'], 'Operation'), work: { type: 'string' } }, required: ['action'] },
}
const fileDefinition = {
  name: 'file',
  description: 'Workspace files. The assistant uses its private workspace; a Gift session/subagent uses only its bound Gift. list needs no other argument. read pages with offset/limit. write replaces a whole file with content. edit replaces old_string exactly once unless replace_all; prefer edit for targeted changes.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'read', 'write', 'edit'], 'File operation'), path: { type: 'string' }, content: { type: 'string' },
    old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' },
    offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 },
  }, required: ['action'] },
}
const buildDefinition = {
  name: 'build',
  description: 'Compile the current Gift, save a draft and open its real preview. Build before preview testing or publish.',
  parameters: emptyParameters,
}
const previewDefinition = {
  name: 'preview',
  description: 'Verify the current real preview. inspect: semantic UI tree. screenshot: actual screen. click: control by testId or visible text. input: enter value by testId or label. logs: console/runtime errors.',
  parameters: { type: 'object', properties: {
    action: actions(['inspect', 'screenshot', 'click', 'input', 'logs'], 'Preview operation'),
    testId: { type: 'string' }, text: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' },
  }, required: ['action'] },
}
const memoryDefinition = {
  name: 'memory',
  description: 'Assistant-only long-term memory. search uses SQLite FTS4/system ICU/BM25 over editable notes and lossless chat archives; results include kind=note/archive. read pages raw archive JSONL. write creates an explicit note, or updates one when id is supplied; use only when the user asks to remember something durable. list inspects notes; remove deletes a note by id. Search proactively for prior decisions, preferences and unknown past details.',
  parameters: { type: 'object', properties: {
    action: actions(['search', 'read', 'write', 'list', 'remove'], 'Memory operation'),
    query: { type: 'string' }, file: { type: 'string' }, id: { type: 'string' }, text: { type: 'string' },
    offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 },
  }, required: ['action'] },
}
const webDefinition = {
  name: 'web',
  description: 'Current external information, separate from on-device memory. search: query the web, optionally with page content; read: fetch one linked/search-result URL as Markdown. Cite URLs used.',
  parameters: { type: 'object', properties: {
    action: actions(['search', 'read'], 'Web operation'), query: { type: 'string' }, url: { type: 'string' },
    count: { type: 'integer', minimum: 1, maximum: 10 }, need_content: { type: 'boolean' },
  }, required: ['action'] },
}
const delegateDefinition = {
  name: 'delegate',
  description: 'Delegate one focused implementation or verification subtask on the current Gift. The subagent shares sources but cannot publish or delegate. Do not delegate the whole request.',
  parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] },
}
const publishDefinition = {
  name: 'publish',
  description: 'Commit and publish the current tested draft after user confirmation. The same runtime must have built it first.',
  parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
}

const definitions = [giftDefinition, workDefinition, squareDefinition, fileDefinition, buildDefinition, previewDefinition, memoryDefinition, webDefinition, delegateDefinition, publishDefinition] as const
const tools: ToolList = definitions.map((definition) => ({ type: 'function', function: definition }))

function toolsNamed(names: readonly string[]): ToolList {
  return tools.filter((tool) => names.includes(tool.function.name))
}

export const unboundTools = toolsNamed(['gift'])
/** The assistant supervises work; it never edits/builds a Gift directly. */
export const generalTools: ToolList = toolsNamed(['gift', 'work', 'square', 'file', 'memory', 'web'])
export const projectTools = toolsNamed(['file', 'build', 'preview', 'delegate', 'publish', 'web'])
export const subagentTools = toolsNamed(['file', 'build', 'preview', 'web'])
