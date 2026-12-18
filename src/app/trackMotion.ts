import { settleCurve } from './settleCurve'
import type { DrawerSide } from './useDrawerGesture'

const translate = (x: number) => `translate3d(${x}px,0,0)`
/** Track offsets are positive toward the desktop and negative toward development. */
export const direction = (side: DrawerSide): number => side === 'left' ? 1 : -1

interface Settling {
  animation: Animation
  /** The display-frame loop a native App follows the track through. */
  frame: number
}

/**
 * Direct motion of the shell track, the one plane the three columns share. A drag writes its
 * transform synchronously; a release animates it into the committed column from the finger's own
 * speed with a Web Animation; a touch that lands on a still-moving track picks it up where it is
 * instead of restarting from the column it left or is reaching. Every end of motion raises
 * `craft:track-settled` on the track.
 */
class TrackMotion {
  private settling?: Settling
  /** Column of the settle in progress; a touch interrupting it continues on that column. */
  private heldSide?: DrawerSide
  /** True from the first dragged pixel until the release's settle is over. */
  private heldByDrag = false
  private track?: HTMLElement

  /** Whether a finger or its release still owns the track. */
  get held(): boolean {
    return this.heldByDrag
  }

  /** Takes the track from a running settle: its offset in px and the column that owns it, or
   *  undefined when nothing was moving. The caller keeps dragging from the same offset. */
  grab(track: HTMLElement): { x: number; side: DrawerSide } | undefined {
    const running = this.settling
    this.track = track
    this.heldByDrag = true
    track.style.transition = 'none'
    if (!running) return undefined
    let x = Number.NaN
    try {
      running.animation.pause()
      running.animation.commitStyles()
      x = new DOMMatrixReadOnly(getComputedStyle(track).transform).m41
    } catch {
      // Not rendered yet: there is no position to keep.
    }
    const side = this.heldSide
    this.release(running)
    track.style.transform = ''
    return side && Number.isFinite(x) ? { x, side } : undefined
  }

  drag(track: HTMLElement, x: number) {
    this.track = track
    this.heldByDrag = true
    if (this.settling) this.release(this.settling)
    track.style.transition = 'none'
    track.style.transform = translate(x)
  }

  /** `from` and `to` are how far `side`'s column is pulled in, in px (0 to its width), so both
   *  drawers share one convention; the track itself moves by that times the column's direction.
   *  `toward` is the release speed in px per ms. `onFrame` runs every display frame of the settle
   *  and once more where it ends, so a native App can follow the track (a script animation raises
   *  no transition events). */
  settle(track: HTMLElement, from: number, to: number, side: DrawerSide, toward: number, onFrame?: () => void) {
    this.track = track
    track.style.transition = 'none'
    track.style.transform = ''
    // Development is on the right: its offsets move the track left. Applying the direction here
    // instead of at the callers is what keeps a release from animating towards the other drawer.
    const sign = direction(side)
    const fromX = from * sign
    const toX = to * sign
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || to === from) {
      this.end(track)
      onFrame?.()
      return
    }
    const { duration, easing } = settleCurve(Math.abs(to - from), toward)
    const settling: Settling = {
      animation: track.animate([{ transform: translate(fromX) }, { transform: translate(toX) }], { duration, easing }),
      frame: 0,
    }
    this.settling = settling
    this.heldSide = side
    const follow = () => {
      onFrame?.()
      if (this.settling === settling) settling.frame = requestAnimationFrame(follow)
    }
    settling.frame = requestAnimationFrame(follow)
    const end = () => {
      if (this.settling !== settling) return
      this.release(settling)
      this.end(track)
      onFrame?.()
    }
    settling.animation.onfinish = end
    settling.animation.oncancel = end
  }

  /** A native App drag snaps the track to chat: nothing may still be animating it. */
  stop() {
    if (!this.settling) return
    this.release(this.settling)
    if (this.track) this.end(this.track)
  }

  private release(settling: Settling) {
    this.settling = undefined
    this.heldSide = undefined
    cancelAnimationFrame(settling.frame)
    settling.animation.oncancel = null
    settling.animation.cancel()
  }

  private end(track: HTMLElement) {
    this.heldByDrag = false
    if (this.track === track) track.style.transition = ''
    track.dispatchEvent(new Event('craft:track-settled'))
  }
}

/** The page has one shell; both drawer gestures and the native App drag move its track. */
export const trackMotion = new TrackMotion()
