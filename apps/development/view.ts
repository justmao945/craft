import type { DevelopmentAgent } from '@craft/sdk'

/** Which page of the Development App is visible. */
export type DevelopmentRoute =
  | { view: 'list' }
  | { view: 'detail'; projectId: string }
  | { view: 'subagents'; projectId: string }

export const LIST_ROUTE: DevelopmentRoute = { view: 'list' }

/** System/Back: subagents -> project detail, detail -> project list, list -> exit (undefined). */
export function backRoute(route: DevelopmentRoute): DevelopmentRoute | undefined {
  if (route.view === 'subagents') return { view: 'detail', projectId: route.projectId }
  if (route.view === 'detail') return LIST_ROUTE
  return undefined
}

/** The project a route addresses while it still exists in the snapshot. */
export function routeProject<T extends { id: string }>(route: DevelopmentRoute, projects: readonly T[]): T | undefined {
  if (route.view === 'list') return undefined
  return projects.find((project) => project.id === route.projectId)
}

export interface SubagentCounts {
  total: number
  running: number
  queued: number
  completed: number
  failed: number
}

export function subagentCounts(agents: readonly DevelopmentAgent[] | undefined): SubagentCounts {
  const counts: SubagentCounts = { total: 0, running: 0, queued: 0, completed: 0, failed: 0 }
  for (const agent of agents ?? []) {
    counts.total += 1
    if (agent.status === 'running') counts.running += 1
    else if (agent.status === 'queued') counts.queued += 1
    else if (agent.status === 'completed') counts.completed += 1
    else if (agent.status === 'failed') counts.failed += 1
  }
  return counts
}
