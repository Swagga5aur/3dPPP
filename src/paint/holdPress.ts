// SPDX-License-Identifier: AGPL-3.0-only
// A press held still on the scan, told from a click and from a drag that
// turns the view: what opens the palette over a colour spot being placed.
//
// Until the press has been held long enough it is nobody's in particular —
// the camera and the click machinery see it as they see any other — so a
// quick click and a drag stay just what they were.

/** A press held this long, milliseconds, opens. */
export const HOLD_MS = 300
/** Moved further than this, in pixels across and down together, a press is a
 *  drag: the viewport's own measure of a click (orthoViewport.ts). */
const DRAG = 6

export class HoldPress {
  private press: {
    id: number
    from: { x: number; y: number }
    at: { x: number; y: number }
    timer: ReturnType<typeof setTimeout>
    state: 'waiting' | 'open' | 'spent'
  } | null = null

  constructor(
    private on: {
      /** Held long enough at this client point: whether it opens there. */
      open: (x: number, y: number) => boolean
      /** An opened press over: let go at this point, or, with null, given up. */
      close: (at: { x: number; y: number } | null) => void
    },
  ) {}

  /** Follow a press just made. */
  begin(e: PointerEvent): void {
    this.drop()
    const at = { x: e.clientX, y: e.clientY }
    this.press = { id: e.pointerId, from: at, at, timer: setTimeout(this.held, HOLD_MS), state: 'waiting' }
    window.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    window.addEventListener('pointercancel', this.onCancel)
    window.addEventListener('blur', this.giveUp)
    window.addEventListener('keydown', this.onKey, true)
  }

  /** Whether the press was opened and given up with the button still down:
   *  letting go of it then is no click. */
  spent(): boolean {
    return this.press?.state === 'spent'
  }

  /** Stop following the press; an opened one is given up. */
  drop(): void {
    const press = this.press
    if (!press) return
    this.press = null
    clearTimeout(press.timer)
    window.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onCancel)
    window.removeEventListener('blur', this.giveUp)
    window.removeEventListener('keydown', this.onKey, true)
    if (press.state === 'open') this.on.close(null)
  }

  private held = (): void => {
    const press = this.press
    if (!press) return
    if (this.on.open(press.at.x, press.at.y)) press.state = 'open'
    else this.drop()
  }

  /** Closed without a choice, the press followed on till it is let go. */
  private giveUp = (): void => {
    if (this.press?.state !== 'open') return this.press?.state === 'waiting' ? this.drop() : undefined
    this.press.state = 'spent'
    this.on.close(null)
  }

  // A second finger is the camera's. The press's own pointerdown comes by
  // here too, on its way up from the canvas.
  private onDown = (e: PointerEvent): void => {
    if (e.pointerId !== this.press?.id) this.giveUp()
  }

  private onMove = (e: PointerEvent): void => {
    const press = this.press
    if (!press || e.pointerId !== press.id) return
    // Another button pressed as well, or the release missed off the window.
    if (e.buttons !== 1) return this.giveUp()
    press.at = { x: e.clientX, y: e.clientY }
    if (press.state === 'waiting' && Math.abs(e.clientX - press.from.x) + Math.abs(e.clientY - press.from.y) > DRAG) this.drop()
  }

  private onUp = (e: PointerEvent): void => {
    const press = this.press
    if (!press || e.pointerId !== press.id) return
    const open = press.state === 'open'
    press.state = 'spent'
    this.drop()
    if (open) this.on.close({ x: e.clientX, y: e.clientY })
  }

  private onCancel = (e: PointerEvent): void => {
    if (e.pointerId === this.press?.id) this.drop()
  }

  // Escape closes what the press opened and nothing more: placing goes on.
  private onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || this.press?.state !== 'open') return
    e.preventDefault()
    e.stopPropagation()
    this.giveUp()
  }
}
