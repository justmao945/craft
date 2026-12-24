import { z } from 'zod'
import type { ToolList } from './providers/types'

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

const appArgument = { type: 'string', description: 'App id or exact name, as app list shows' }
const actions = (values: readonly string[], description: string) => ({ type: 'string', enum: values, description })
const emptyParameters = { type: 'object', properties: {} }

const appDefinition = {
  name: 'app',
  description: 'Manage Apps and their source snapshots. list: inspect builds/projects (status: published, published+draft, draft, none); avoid repeated lists after remove, which already returns the remaining status. create: make an empty App (normally use work start instead). open: run its release or draft. remove: remove its release or development project after confirmation; layer is release or project. history: list source snapshots. checkpoint: create a source snapshot with message. rollback: restore a snapshot by snapshot id after confirmation.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'create', 'open', 'remove', 'history', 'checkpoint', 'rollback'], 'Operation'),
    app: appArgument, name: { type: 'string' }, layer: { type: 'string', enum: ['release', 'project'] },
    message: { type: 'string', description: 'Checkpoint message' }, snapshot: { type: 'string', description: 'Snapshot id from history' },
  }, required: ['action'] },
}
const workDefinition = {
  name: 'work',
  description: 'Talk to persistent App work sessions asynchronously. start: create an App when app is omitted, or resume the named App; send: queue a follow-up for a running/idle session; status: inspect mailbox state with a compact todo summary and capped latest report (completion reports arrive automatically; check sparingly); stop: stop it and clear its queue. start/send return immediately and address the durable session by App id.',
  parameters: { type: 'object', properties: {
    action: actions(['start', 'send', 'status', 'stop'], 'Mailbox operation'),
    app: appArgument, brief: { type: 'string', description: 'Self-contained request in the user language' },
  }, required: ['action'] },
}
const fileDefinition = {
  name: 'file',
  description: 'Workspace files. The assistant uses its private workspace; an App session/subagent uses only its bound App. list needs no other argument. read pages with offset/limit. write replaces a whole file with content. edit replaces old_string exactly once unless replace_all; prefer edit for targeted changes.',
  parameters: { type: 'object', properties: {
    action: actions(['list', 'read', 'write', 'edit'], 'File operation'), path: { type: 'string' }, content: { type: 'string' },
    old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' },
    offset: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1 },
  }, required: ['action'] },
}
const buildDefinition = {
  name: 'build',
  description: 'Compile the current App, save a draft and render it off-screen for preview checks without covering the app. Build before preview testing or publish.',
  parameters: emptyParameters,
}
const previewDefinition = {
  name: 'preview',
  description: 'Verify the current real off-screen preview. inspect: compact semantic UI tree of visible/labelled elements (capped). screenshot: actual rendered screen. click: control by testId or visible text. input: enter value by testId or label. logs: recent capped console/runtime errors. sequence: run several click/input steps in order, wait briefly, then capture one screenshot by default; prefer it for a whole interaction flow instead of separate click/screenshot rounds. click/input accept screenshot=true to capture right after that action.',
  parameters: { type: 'object', properties: {
    action: actions(['inspect', 'screenshot', 'click', 'input', 'logs', 'sequence'], 'Preview operation'),
    testId: { type: 'string' }, text: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' },
    steps: { type: 'array', maxItems: 12, items: { type: 'object', properties: {
      action: actions(['click', 'input'], 'Step operation'),
      testId: { type: 'string' }, text: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' },
    }, required: ['action'] } },
    screenshot: { type: 'boolean', description: 'Capture a screenshot after the action/sequence (default true for sequence, false for click/input unless true)' },
    waitMs: { type: 'integer', minimum: 0, maximum: 2000, description: 'Settle delay before the screenshot; default 100-120ms' },
  }, required: ['action'] },
}

const todoDefinition = {
  name: 'todo',
  description: 'Read or replace the shared task plan. write takes the complete ordered items array (empty clears it); content is required, id/status are optional, and at most one item is in_progress. The assistant may read an App plan by app id or exact name; the main development agent updates its own plan after verified steps and subagents never edit it.',
  parameters: { type: 'object', properties: {
    action: actions(['read', 'write'], 'Plan operation'), app: appArgument,
    items: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string' }, content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
    }, required: ['content'] } },
  }, required: ['action'] },
}
const memoryDefinition = {
  name: 'memory',
  description: 'Assistant-only long-term memory and persona. search uses SQLite FTS4/system ICU/BM25 over editable notes and durable chat events; results include kind=note/event with concise event snippets (notes capped); read with seq returns raw events around a hit; read with key returns a durable JSON value. write with text creates a note, or replaces one when id is supplied. Keep one note per topic: you judge whether an existing note covers the same thing — search for it first, and when it does, rewrite that note by id so the old and new facts share one entry instead of near-duplicates; create a separate note only for a genuinely different topic. write with key and value stores a durable JSON value. The persona key holds {id, custom}; reading it also lists presets, and writing a preset id or custom prompt applies from the next message. list inspects notes; remove deletes a note by id. Search proactively for prior decisions, preferences and unknown past details.',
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
  description: 'Persistent native Android background tasks, executed even after the Kaiwu Craft process exits. create requires a self-contained brief and exactly one timing: inMinutes, runAt (ISO 8601), or dailyAt (HH:mm, repeating daily). kind=reminder posts the brief locally; kind=agent independently asks the configured model with the device date/time/timezone and stores/notifies its answer, without chat tools. For recurrence use interval plus unit=hours|days|months (positive integer); months follow the calendar, not a fixed 30 days. dailyAt cannot be combined with recurrence. list returns current time, health, compact tasks with capped brief/result previews, and up to 3 recent runs; cancel removes a task by id. create returns the compact task and health. exactAlarms=false: tasks may run late until the user allows alarms and reminders for Kaiwu Craft in system settings. notifications=false: results stay invisible until Kaiwu Craft notifications are on. background says whether an alarm has started Kaiwu Craft itself; while vendor is vivo and background is not verified, or background is failed, add one short note asking the user to allow auto-start and background power use for Kaiwu Craft in the system settings (vivo/iQOO, verified on OriginOS: app info > 权限 > 所有权限 > 自启动, and app info > 电量 > 后台耗电管理 > 允许后台耗电), because otherwise an alarm cannot wake a frozen or killed app and the task only runs when Kaiwu Craft is next opened. recent lists the latest runs with source and lateMs: alarm is on time; fallback or startup means that run\'s alarm never arrived, which explains a late or missed task.',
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
  description: 'Current external information, separate from on-device memory. search: query the web (default 5 concise results, max 6; need_content adds short capped excerpts, best only when snippets are insufficient); read: fetch one URL as a capped Markdown excerpt. Prefer search for breadth, then read one result for detail. Cite URLs used.',
  parameters: { type: 'object', properties: {
    action: actions(['search', 'read'], 'Web operation'), query: { type: 'string' }, url: { type: 'string' },
    count: { type: 'integer', minimum: 1, maximum: 6 },
    need_content: { type: 'boolean', description: 'Include a short excerpt per result; use web read for full detail' },
  }, required: ['action'] },
}
const delegateDefinition = {
  name: 'delegate',
  description: 'Delegate one focused, self-contained subtask to a subagent with its own context and the configured subagent model route. In an App work session the subagent shares this App\'s sources and may use file, build, preview and web; in the assistant chat it performs general research or analysis with file and web in the assistant workspace. Parallel subtasks must be independent and use non-overlapping files; do not delegate the whole request. The subagent cannot edit the shared plan, publish, create Apps, manage work or delegate further; it returns a concise report.',
  parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] },
}
const deviceDefinition = {
  name: 'device',
  description: `The user's phone outside Kaiwu Craft. status: battery, charging, network, storage, local time/timezone, model, screen, volume and which access is already allowed. calendar: operation calendars | events (from/to ISO 8601, default last day to next 30 days) | create (title, start, end; all-day uses yyyy-MM-dd dates and end is exclusive) | update | delete (eventId from events). It asks for calendar access on first use. location: the current position as latitude/longitude; stale=true means only an old last known fix was available. contacts: find by name or number. Ask only for what the request needs and do not probe the phone unprompted.`,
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
  description: 'Publish the current tested draft as a release after user confirmation. The same runtime must have built it first.',
  parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
}

const definitions = [appDefinition, workDefinition, fileDefinition, buildDefinition, previewDefinition, todoDefinition, memoryDefinition, scheduleDefinition, webDefinition, deviceDefinition, delegateDefinition, publishDefinition] as const
const tools: ToolList = definitions.map((definition) => ({ type: 'function', function: definition }))

function toolsNamed(names: readonly string[]): ToolList {
  return tools.filter((tool) => names.includes(tool.function.name))
}

export const unboundToolNames = ['app'] as const
export const appToolNames = ['app', 'file', 'build', 'preview', 'todo', 'delegate', 'publish', 'web'] as const
export const generalToolNames = ['app', 'work', 'file', 'todo', 'memory', 'schedule', 'web', 'device', 'delegate'] as const
export const projectToolNames = ['file', 'build', 'preview', 'todo', 'delegate', 'publish', 'web'] as const
export const subagentToolNames = ['file', 'build', 'preview', 'web'] as const
export const generalSubagentToolNames = ['file', 'web'] as const

export const unboundTools = toolsNamed(unboundToolNames)
/** The assistant supervises work; it never edits/builds an App directly. */
export const generalTools: ToolList = toolsNamed(generalToolNames)
export const projectTools: ToolList = toolsNamed(projectToolNames)
/** Shared-source App subagents never own the parent plan or spawn work. */
export const subagentTools: ToolList = toolsNamed(subagentToolNames)
/** General-chat subagents stay in the assistant workspace without App or plan ownership. */
export const generalSubagentTools: ToolList = toolsNamed(generalSubagentToolNames)
