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
  description: 'Manage Gifts and their source snapshots. list: inspect builds/projects. create: make an empty Gift (normally use work start instead). open: run its release or draft. remove: remove its release or development project after confirmation; layer is release or project. history: list source snapshots. checkpoint: create a source snapshot with message. rollback: restore a snapshot by snapshot id after confirmation. update: for a Square Gift, checkpoint changed local sources, fetch official upstream, adopt that Gift\'s upstream sources with a local snapshot, then start verification and publishing work only when upstream differs from the installed release.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'create', 'open', 'remove', 'history', 'checkpoint', 'rollback', 'update'], 'Operation'),
    gift: giftArgument, name: { type: 'string' }, layer: { type: 'string', enum: ['release', 'project'] },
    message: { type: 'string', description: 'Checkpoint message' }, snapshot: { type: 'string', description: 'Snapshot id from history' },
    checkpoint: { type: 'boolean', description: 'For update, checkpoint changed Gift sources before adopting upstream; defaults to true' },
  }, required: ['action'] },
}
const workDefinition = {
  name: 'work',
  description: 'Talk to persistent Gift work sessions asynchronously. start: create a Gift when gift is omitted, or resume the named Gift; send: queue a follow-up for a running/idle session; status: inspect current/queued work, its latest report and shared todo progress; stop: stop it and clear its queue. start/send return immediately and address the durable session by Gift id. Completion reports arrive in the assistant conversation automatically.',
  parameters: { type: 'object', properties: {
    action: actions(['start', 'send', 'status', 'stop'], 'Mailbox operation'),
    gift: giftArgument, brief: { type: 'string', description: 'Self-contained request in the user language' },
  }, required: ['action'] },
}
const squareDefinition = {
  name: 'square',
  description: 'Square works and the shared source repository (one local clone of the official Craft monorepo; every Gift\'s sources live under gifts/<id>/). list: discover works and installation state. install: compile a work from fetched upstream/master and install/reuse it as a Gift. remove: remove the installed Square Gift after confirmation. status: inspect local changes and ahead/behind counts without network. sync: fetch official upstream only; it never changes a local workspace, and the catalog and work sources are always read from gifts/catalog.json and gifts/<id>/ in upstream/master. push: back up local main to the repository selected on the GitHub page using native encrypted authorization; no URL or token is accepted, and a rejected non-fast-forward push is reported as-is. work is the id or localized name from list.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'install', 'remove', 'status', 'sync', 'push'], 'Operation'),
    work: { type: 'string' },
  }, required: ['action'] },
}
const craftDefinition = {
  name: 'craft',
  description: 'Read-only official Craft host source at upstream/master, for understanding or matching Android native bridge/API implementation (Java/Kotlin host code, MainActivity, plugins). These files are never editable from a Gift. list: repo-relative file paths under the optional path (whole tree when omitted, capped at 500). read: one upstream file with offset/limit. It cannot write, edit or read outside upstream, and never addresses a Gift workspace.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'read'], 'Read-only operation'),
    path: { type: 'string', description: 'Upstream directory to list, or the file to read (required for read)' },
    offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 },
  }, required: ['action'] },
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
  description: 'Compile the current Gift, save a draft and render it off-screen for preview checks without covering the app. Build before preview testing or publish.',
  parameters: emptyParameters,
}
const previewDefinition = {
  name: 'preview',
  description: 'Verify the current real off-screen preview. inspect: semantic UI tree. screenshot: actual rendered screen. click: control by testId or visible text. input: enter value by testId or label. logs: console/runtime errors.',
  parameters: { type: 'object', properties: {
    action: actions(['inspect', 'screenshot', 'click', 'input', 'logs'], 'Preview operation'),
    testId: { type: 'string' }, text: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' },
  }, required: ['action'] },
}

const todoDefinition = {
  name: 'todo',
  description: 'Read or replace the shared task plan. write takes the complete ordered items array (empty clears it); content is required, id/status are optional, and at most one item is in_progress. The assistant may read a Gift plan by gift id or exact name; development agents update their own plan after verified steps.',
  parameters: { type: 'object', properties: {
    action: actions(['read', 'write'], 'Plan operation'), gift: giftArgument,
    items: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string' }, content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
    }, required: ['content'] } },
  }, required: ['action'] },
}
const memoryDefinition = {
  name: 'memory',
  description: 'Assistant-only long-term memory and persona. search uses SQLite FTS4/system ICU/BM25 over editable notes and durable chat events; results include kind=note/event. read with seq returns raw events around a hit; read with key returns a durable JSON value. write with text creates a note, or replaces one when id is supplied. Keep one note per topic: you judge whether an existing note covers the same thing — search for it first, and when it does, rewrite that note by id so the old and new facts share one entry instead of near-duplicates; create a separate note only for a genuinely different topic. write with key and value stores a durable JSON value. The persona key holds {id, custom}; reading it also lists presets, and writing a preset id or custom prompt applies from the next message. list inspects notes; remove deletes a note by id. Search proactively for prior decisions, preferences and unknown past details.',
  parameters: { type: 'object', properties: {
    action: actions(['search', 'read', 'write', 'list', 'remove'], 'Memory operation'),
    query: { type: 'string' }, seq: { type: 'integer', minimum: 1 }, id: { type: 'string' }, text: { type: 'string' },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
    key: { type: 'string', description: 'Durable key for read/write, e.g. persona' },
    value: { description: 'Any JSON value for key write; persona uses {id: preset id or custom, custom: prompt text}' },
  }, required: ['action'] },
}
const scheduleDefinition = {
  name: 'schedule',
  description: 'Persistent native Android background tasks, executed even after the Craft process exits. create requires a self-contained brief and exactly one timing: inMinutes, runAt (ISO 8601), or dailyAt (HH:mm, repeating daily). kind=reminder posts the brief locally; kind=agent independently asks the configured model with the device date/time/timezone and stores/notifies its answer, without chat tools. For recurrence use interval plus unit=hours|days|months (positive integer); months follow the calendar, not a fixed 30 days. dailyAt cannot be combined with recurrence. list returns current time, tasks and latest results; cancel removes a task by id. create and list also return health. exactAlarms=false: tasks may run late until the user allows alarms and reminders for Craft in system settings. notifications=false: results stay invisible until Craft notifications are on. background says whether an alarm has started Craft itself; while vendor is vivo and background is not verified, or background is failed, add one short note asking the user to allow auto-start and background power use for Craft in the system settings (vivo/iQOO, verified on OriginOS: app info > 权限 > 所有权限 > 自启动, and app info > 电量 > 后台耗电管理 > 允许后台耗电), because otherwise an alarm cannot wake a frozen or killed app and the task only runs when Craft is next opened. recent lists the latest runs with source and lateMs: alarm is on time; fallback or startup means that run\'s alarm never arrived, which explains a late or missed task.',
  parameters: { type: 'object', properties: {
    action: actions(['create', 'list', 'cancel'], 'Schedule operation'),
    id: { type: 'string', description: 'Task id for cancel' },
    kind: { type: 'string', enum: ['reminder', 'agent'], description: 'Local notification or independent model task; default reminder' },
    title: { type: 'string' }, brief: { type: 'string', description: 'Complete notification text or model instruction' },
    inMinutes: { type: 'number', minimum: 1 }, runAt: { type: 'string', description: 'ISO 8601 date-time' },
    dailyAt: { type: 'string', description: 'Local HH:mm, repeats every day' },
    interval: { type: 'integer', minimum: 1, description: 'Recurrence amount; requires unit' },
    unit: { type: 'string', enum: ['hours', 'days', 'months'], description: 'Calendar unit for interval' },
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
const deviceDefinition = {
  name: 'device',
  description: `The user's phone outside Craft. status: battery, charging, network, storage, local time/timezone, model, screen, volume and which access is already allowed. calendar: operation calendars | events (from/to ISO 8601, default last day to next 30 days) | create (title, start, end; all-day uses yyyy-MM-dd dates and end is exclusive) | update | delete (eventId from events). It asks for calendar access on first use. location: the current position as latitude/longitude; stale=true means only an old last known fix was available. contacts: find by name or number. Ask only for what the request needs and do not probe the phone unprompted.`,
  parameters: { type: 'object', properties: {
    action: actions(['status', 'calendar', 'location', 'contacts'], 'What to read or change'),
    operation: actions(['calendars', 'events', 'create', 'update', 'delete'], 'Calendar operation'),
    from: { type: 'string' }, to: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200 },
    title: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, allDay: { type: 'boolean' },
    eventId: { type: 'string' }, calendarId: { type: 'string' }, location: { type: 'string' }, description: { type: 'string' },
    timeoutMs: { type: 'integer', minimum: 1000, maximum: 30000 },
    query: { type: 'string', description: 'Contact name or number' },
  }, required: ['action'] },
}
const publishDefinition = {
  name: 'publish',
  description: 'Commit and publish the current tested draft after user confirmation. The same runtime must have built it first.',
  parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
}

const definitions = [giftDefinition, workDefinition, squareDefinition, craftDefinition, fileDefinition, buildDefinition, previewDefinition, todoDefinition, memoryDefinition, scheduleDefinition, webDefinition, deviceDefinition, delegateDefinition, publishDefinition] as const
const tools: ToolList = definitions.map((definition) => ({ type: 'function', function: definition }))

function toolsNamed(names: readonly string[]): ToolList {
  return tools.filter((tool) => names.includes(tool.function.name))
}

export const unboundTools = toolsNamed(['gift'])
/** The assistant supervises work; it never edits/builds a Gift directly. */
export const generalTools: ToolList = toolsNamed(['gift', 'work', 'square', 'file', 'todo', 'memory', 'schedule', 'web', 'device'])
export const projectTools = toolsNamed(['craft', 'file', 'build', 'preview', 'todo', 'delegate', 'publish', 'web'])
export const subagentTools = toolsNamed(['craft', 'file', 'build', 'preview', 'todo', 'web'])
