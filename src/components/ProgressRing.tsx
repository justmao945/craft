import type { CSSProperties } from 'react'
/** A thin circular progress indicator; `indeterminate` shows the active sweep without a value arc.
 * `size` must match the rendered CSS pixel size: the viewBox uses CSS pixels so stroke dash lengths
 * stay exact on Android WebView (where pathLength + a scaled viewBox skews dasharray fractions). */
export function ProgressRing({ progress, size, active = false, indeterminate = false, className = '' }: {
  /** 0-100. */
  progress?: number
  /** Rendered diameter in CSS pixels. */
  size: number
  active?: boolean
  indeterminate?: boolean
  className?: string
}) {
  const percent = Math.max(0, Math.min(100, progress ?? 0))
  const radius = size * 0.45
  const center = size / 2
  const circumference = 2 * Math.PI * radius
  const angle = percent / 100 * Math.PI * 2
  const headX = center + radius * Math.cos(angle)
  const headY = center + radius * Math.sin(angle)
  const showValue = !indeterminate && progress !== undefined
  const style = { '--ring-length': `${circumference}px` } as CSSProperties
  return <svg className={`progress-ring${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
    viewBox={`0 0 ${size} ${size}`} style={style} aria-hidden="true">
    <circle className="progress-ring-track" cx={center} cy={center} r={radius} />
    {showValue && <circle className="progress-ring-value" cx={center} cy={center} r={radius}
      strokeDasharray={`${percent / 100 * circumference} ${circumference}`} />}
    {active && showValue && <>
      <circle className="progress-ring-head-glow" cx={headX} cy={headY} r={size * 0.13} />
      <circle className="progress-ring-head" cx={headX} cy={headY} r={size * 0.056} />
    </>}
    {active && !showValue && <circle className="progress-ring-sweep" cx={center} cy={center} r={radius}
      strokeDasharray={`${circumference * 0.22} ${circumference}`} />}
  </svg>
}
