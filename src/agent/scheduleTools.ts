import { schedules } from '../platform/native'
import type { ScheduleUnit } from '../shared/schedules'
import { compactScheduleList, compactScheduleTask } from './toolOutput'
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
      const { task, health } = await schedules.create({
        title: optionalString(args, 'title') ?? brief.slice(0, 60), brief, kind, ...timing,
      })
      return { task: compactScheduleTask(task), health }
    }
    case 'list':
      return compactScheduleList(await schedules.list())
    case 'cancel':
      await schedules.cancel(stringArgument(args, 'id'))
      return { ok: true }
    default:
      throw new Error('Unknown schedule action')
  }
}

function scheduleTime(args: ToolArguments): { runAt: number; intervalValue: number; intervalUnit: ScheduleUnit } {
  const absolute = optionalString(args, 'runAt')
  const delay = optionalNumber(args, 'inMinutes')
  const daily = optionalString(args, 'dailyAt')
  if ([absolute !== undefined, delay !== undefined, daily !== undefined].filter(Boolean).length !== 1) {
    throw new Error('Choose exactly one of runAt, inMinutes or dailyAt')
  }
  const intervalValue = Math.floor(optionalNumber(args, 'interval') ?? 0)
  const unit = optionalString(args, 'unit')
  if (intervalValue > 0 && unit !== 'hours' && unit !== 'days' && unit !== 'months') {
    throw new Error('Recurring tasks require unit=hours, days or months')
  }
  if (intervalValue === 0 && unit !== undefined) throw new Error('One-shot tasks do not use a recurrence unit')
  const intervalUnit: ScheduleUnit = intervalValue > 0 ? unit as 'hours' | 'days' | 'months' : ''
  if (absolute) {
    const runAt = Date.parse(absolute)
    if (!Number.isFinite(runAt)) throw new Error('runAt must be an ISO 8601 date-time')
    return { runAt, intervalValue, intervalUnit }
  }
  if (delay !== undefined) return { runAt: Date.now() + delay * 60_000, intervalValue, intervalUnit }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(daily as string)
  if (!match || intervalValue !== 0 || unit !== undefined) {
    throw new Error('dailyAt uses HH:mm and cannot be combined with a recurrence')
  }
  const runAt = new Date()
  runAt.setHours(Number(match[1]), Number(match[2]), 0, 0)
  if (runAt.getTime() <= Date.now()) runAt.setDate(runAt.getDate() + 1)
  return { runAt: runAt.getTime(), intervalValue: 1, intervalUnit: 'days' }
}
