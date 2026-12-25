import { appState, byDate } from './appPresentation'
import type { Conversation, Conversations } from './conversations'
import type { AppInfo } from '../shared/types'

const active = (live: Conversation | undefined) => !!(live?.busy || live?.queued || live?.waitingForConfirmation)
const openPlan = (live: Conversation | undefined) => !!live?.todos.some((item) => item.status !== 'completed')

/** Published, idle, and without an unfinished task plan. */
export function developmentProjectCompleted(app: AppInfo, live: Conversation | undefined): boolean {
  return appState(app) === 'published' && !active(live) && !openPlan(live)
}

/** Active or unfinished projects, plus published projects with a workspace so the task list
 *  keeps a completed section below development. */
export function developmentProjects(apps: AppInfo[], conversations: Conversations): AppInfo[] {
  return apps.filter((app) => {
    if (app.system) return false
    const live = conversations.peek(app.id)
    if (appState(app) !== 'published' || active(live) || openPlan(live)) return true
    return app.hasWorkspace
  }).sort((a, b) => {
    const aLive = conversations.peek(a.id)
    const bLive = conversations.peek(b.id)
    const aDone = developmentProjectCompleted(a, aLive)
    const bDone = developmentProjectCompleted(b, bLive)
    if (aDone !== bDone) return aDone ? 1 : -1
    return Number(active(bLive)) - Number(active(aLive)) || byDate(a, b)
  })
}

/** The subset of conversation state mapped into the Development snapshot. Streamed chat text and
 *  general revisions stay out so unrelated deltas do not rebuild/publish every project. */
export interface DevelopmentFeedInput {
  appId: string
  live: Conversation | undefined
  busy: boolean
  queued: number
  waiting: boolean
  startedAt: number
  status: string
  steps: Conversation['steps'] | undefined
  todos: Conversation['todos'] | undefined
  taskRecords: Conversation['taskRecords'] | undefined
  liveTaskUsage: Conversation['liveTaskUsage']
  agentsRevision: number
}

export function developmentFeedInputs(projects: readonly AppInfo[], conversations: Conversations): DevelopmentFeedInput[] {
  return projects.map((app) => {
    const live = conversations.peek(app.id)
    if (!live) {
      return {
        appId: app.id, live: undefined, busy: false, queued: 0, waiting: false,
        startedAt: 0, status: '', steps: undefined, todos: undefined,
        taskRecords: undefined, liveTaskUsage: undefined, agentsRevision: 0,
      }
    }
    return {
      appId: app.id,
      live,
      busy: live.busy,
      queued: live.queued,
      waiting: live.waitingForConfirmation,
      startedAt: live.startedAt,
      status: live.status,
      steps: live.steps,
      todos: live.todos,
      taskRecords: live.taskRecords,
      liveTaskUsage: live.liveTaskUsage,
      agentsRevision: live.agents.revision,
    }
  })
}

export function sameDevelopmentFeedInputs(
  previous: readonly DevelopmentFeedInput[] | undefined,
  next: readonly DevelopmentFeedInput[],
): boolean {
  if (!previous || previous.length !== next.length) return false
  return previous.every((item, index) => {
    const other = next[index]
    return item.appId === other.appId
      && item.live === other.live
      && item.busy === other.busy
      && item.queued === other.queued
      && item.waiting === other.waiting
      && item.startedAt === other.startedAt
      && item.status === other.status
      && item.steps === other.steps
      && item.todos === other.todos
      && item.taskRecords === other.taskRecords
      && item.liveTaskUsage === other.liveTaskUsage
      && item.agentsRevision === other.agentsRevision
  })
}
