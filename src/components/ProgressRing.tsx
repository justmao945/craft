/** A thin circular progress indicator; `indeterminate` shows the active sweep without a value arc. */
export function ProgressRing({ progress, active = false, indeterminate = false, className = '' }: {
  /** 0-100. */
  progress?: number
  active?: boolean
  indeterminate?: boolean
  className?: string
}) {
  const percent = Math.max(0, Math.min(100, progress ?? 0))
  const angle = percent / 100 * Math.PI * 2
  const headX = 50 + 45 * Math.cos(angle)
  const headY = 50 + 45 * Math.sin(angle)
  const showValue = !indeterminate && progress !== undefined
  return <svg className={`progress-ring${active ? ' active' : ''}${className ? ` ${className}` : ''}`} viewBox="0 0 100 100" aria-hidden="true">
    <circle className="progress-ring-track" cx="50" cy="50" r="45" pathLength="100" />
    {showValue && <circle className="progress-ring-value" cx="50" cy="50" r="45" pathLength="100"
      strokeDasharray={`${percent} 100`} />}
    {active && showValue && <>
      <circle className="progress-ring-head-glow" cx={headX} cy={headY} r="13" />
      <circle className="progress-ring-head" cx={headX} cy={headY} r="5.6" />
    </>}
    {active && !showValue && <circle className="progress-ring-sweep" cx="50" cy="50" r="45" pathLength="100"
      strokeDasharray="22 78" />}
  </svg>
}
