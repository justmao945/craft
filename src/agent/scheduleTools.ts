import { schedules } from '../native'
import { optionalNumber, optionalString, stringArgument } from './tools'
import type { ToolArguments } from './tools'

/** Assistant-facing durable Android schedules. */
export async function executeScheduleTool(args: ToolArguments): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'create': {
      const brief = stringArgument(args, 'brief')
      const kind = optionalString(args, 'kind') ?? 'reminder'
      if (kind !== 'reminder' && kind !== 'agent') throw new Error('Schedule kind must be reminder or agent')
      const timing = scheduleTime(args)
      const task = await schedules.create({
        title: optionalString(args, 'title') ?? brief.slice(0, 60), brief, kind, ...timing,
      })
      return { task }
    }
    case 'list':
      return schedules.list()
    case 'cancel':
      await schedules.cancel(stringArgument(args, 'id'))
      return { ok: true }
    default:
      throw new Error('Unknown schedule action')
  }
}

function scheduleTime(args: ToolArguments): { runAt: number; intervalMinutes: number } {
  const absolute = optionalString(args, 'runAt')
  const delay = optionalNumber(args, 'inMinutes')
  const daily = optionalString(args, 'dailyAt')
  if ([absolute !== undefined, delay !== undefined, daily !== undefined].filter(Boolean).length !== 1) {
    throw new Error('Choose exactly one of runAt, inMinutes or dailyAt')
  }
  const interval = Math.floor(optionalNumber(args, 'intervalMinutes') ?? 0)
  if (interval !== 0 && interval < 15) throw new Error('Recurring tasks must repeat every 15 minutes or more')
  if (absolute) {
    const runAt = Date.parse(absolute)
    if (!Number.isFinite(runAt)) throw new Error('runAt must be an ISO 8601 date-time')
    return { runAt, intervalMinutes: interval }
  }
  if (delay !== undefined) return { runAt: Date.now() + delay * 60_000, intervalMinutes: interval }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(daily as string)
  if (!match || interval !== 0) throw new Error('dailyAt uses HH:mm and cannot be combined with intervalMinutes')
  const runAt = new Date()
  runAt.setHours(Number(match[1]), Number(match[2]), 0, 0)
  if (runAt.getTime() <= Date.now()) runAt.setDate(runAt.getDate() + 1)
  return { runAt: runAt.getTime(), intervalMinutes: 1440 }
}
