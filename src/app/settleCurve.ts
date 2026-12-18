/** A released drag settles into its column without a speed jump: the curve starts at the
 *  finger's own speed and ends at rest. PreviewDragController.settle mirrors this for the native
 *  App drag, so the App and the CSS columns settle alike. Distances in px, speeds in px per ms. */
const MIN_MS = 150
const MAX_MS = 420
/** Normalized speed a free release starts with, in covers of the distance per curve length. */
const SLOPE = 2.4
const REST = 'cubic-bezier(.2,.85,.2,1)'

/** `toward` is the release speed in the direction of the target; at rest or moving away it is 0. */
export function settleCurve(distance: number, toward: number): { duration: number; easing: string } {
  const span = Math.max(1, distance)
  if (toward < 0.05) return { duration: Math.min(380, Math.max(200, 160 + span * 0.7)), easing: REST }
  const duration = Math.min(MAX_MS, Math.max(MIN_MS, SLOPE * span / toward))
  const slope = toward * duration / span
  const y = Math.min(1, slope * 0.2)
  return { duration, easing: `cubic-bezier(${(y < 1 ? 0.2 : 1 / slope).toFixed(3)},${y.toFixed(3)},.2,1)` }
}
