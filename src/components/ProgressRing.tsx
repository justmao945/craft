/** A thin circular progress indicator; `indeterminate` shows the active sweep without a value arc. */
export function ProgressRing({ progress, active = false, indeterminate = false, className = '' }: {
  /** 0-100. */
  progress?: number
  active?: boolean
  indeterminate?: boolean
  className?: string
}) {
  const percent = Math.max(0, Math.min(100, progress ?? 0))
  return <svg className={`progress-ring${active ? ' active' : ''}${className ? ` ${className}` : ''}`} viewBox="0 0 100 100" aria-hidden="true">
    <circle className="progress-ring-track" cx="50" cy="50" r="45" pathLength="100" />
    {!indeterminate && progress !== undefined && <circle className="progress-ring-value" cx="50" cy="50" r="45" pathLength="100"
      strokeDasharray={`${percent} 100`} />}
    {active && <circle className="progress-ring-sweep" cx="50" cy="50" r="45" pathLength="100"
      strokeDasharray={indeterminate ? '24 76' : '14 86'} />}
  </svg>
}
