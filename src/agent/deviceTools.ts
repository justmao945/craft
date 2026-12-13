import { device } from '../platform/device'
import type { DeviceCalendarEvent, DeviceContact, DeviceLocation, DevicePermission } from '../platform/device'
import { optionalNumber, optionalString, stringArgument } from './tools'
import type { ToolArguments } from './tools'

/** Literal from CraftDevicePlugin: the OS refused; asking once for the permission can fix it. */
const PERMISSION_DENIED = 'PERMISSION_DENIED'

function denied(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === PERMISSION_DENIED
}

function hint(name: DevicePermission): string {
  const label = name === 'contacts' ? 'contacts' : name
  return `The user has not allowed ${label} access. Ask them to allow it in the Android permission dialog, then retry.`
}

/** Runs a native call; when the OS refused the permission, asks once and retries after a grant.
 *  A denial, or no foreground activity to show the dialog in, comes back as a clear tool error. */
async function allowed<T>(name: DevicePermission, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!denied(error)) throw error
    const answer = await device.request({ name })
    if (!answer.granted) {
      throw new Error(answer.reason === 'foreground' ? `Open Craft to let the user allow ${name} access.` : hint(name))
    }
    try {
      return await run()
    } catch (retryError) {
      if (denied(retryError)) throw new Error(hint(name))
      throw retryError
    }
  }
}

function limitArgument(args: ToolArguments, fallback: number, maximum: number): number {
  const value = optionalNumber(args, 'limit')
  return value === undefined ? fallback : Math.max(1, Math.min(maximum, Math.floor(value)))
}

/** A partial event patch: absent arguments stay untouched in the native update. */
function eventPatch(args: ToolArguments): Record<string, string | boolean> {
  const patch: Record<string, string | boolean> = {}
  const title = optionalString(args, 'title')
  const start = optionalString(args, 'start')
  const end = optionalString(args, 'end')
  const location = optionalString(args, 'location')
  const description = optionalString(args, 'description')
  if (title !== undefined) patch.title = title
  if (start !== undefined) patch.start = start
  if (end !== undefined) patch.end = end
  if (location !== undefined) patch.location = location
  if (description !== undefined) patch.description = description
  if (typeof args.allDay === 'boolean') patch.allDay = args.allDay
  return patch
}

async function calendar(args: ToolArguments): Promise<unknown> {
  switch (optionalString(args, 'operation') ?? 'events') {
    case 'calendars':
      return allowed('calendar', () => device.calendars({}))
    case 'events': {
      const from = optionalString(args, 'from')
      const to = optionalString(args, 'to')
      return allowed('calendar', () => device.events({ from, to, limit: limitArgument(args, 50, 200) }))
    }
    case 'create': {
      const title = stringArgument(args, 'title')
      const start = stringArgument(args, 'start')
      const end = stringArgument(args, 'end')
      return allowed('calendar', () => device.createEvent({
        title, start, end,
        allDay: args.allDay === true,
        calendarId: optionalString(args, 'calendarId'),
        location: optionalString(args, 'location'),
        description: optionalString(args, 'description'),
      }))
    }
    case 'update':
      return allowed('calendar', () => device.updateEvent({
        eventId: stringArgument(args, 'eventId'),
        ...eventPatch(args),
      }))
    case 'delete':
      return allowed('calendar', () => device.deleteEvent({ eventId: stringArgument(args, 'eventId') }))
    default:
      throw new Error('Unknown calendar operation')
  }
}

/** The assistant's `device` tool: the phone's status, calendar, location and contacts. */
export async function executeDeviceTool(args: ToolArguments): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'status':
      return device.status({})
    case 'calendar':
      return calendar(args)
    case 'location':
      return allowed('location', () => device.location({ timeoutMs: optionalNumber(args, 'timeoutMs') }))
    case 'contacts':
      return allowed('contacts', () => device.contacts({
        query: optionalString(args, 'query') ?? '',
        limit: limitArgument(args, 10, 50),
      }))
    default:
      throw new Error('Unknown device action')
  }
}

export type { DeviceCalendarEvent, DeviceContact, DeviceLocation }
