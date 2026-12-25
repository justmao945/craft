import type { DevelopmentProject } from '@craft/sdk'
import { toneOf } from './metrics'

export function ProjectIcon({ project, large = false }: { project: DevelopmentProject; large?: boolean }) {
  const initial = Array.from(project.name.trim())[0] || '?'
  const iconSrc = project.icon ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(project.icon.svg)}` : undefined
  return <span
    className={`dev-app-icon${large ? ' lg' : ''}${project.icon ? ' custom' : ` tone-${toneOf(project.id)}`}`}
    style={project.icon ? { background: project.icon.background } : undefined}
    aria-hidden="true">
    {iconSrc ? <img src={iconSrc} alt="" draggable={false} /> : <span>{initial}</span>}
  </span>
}
