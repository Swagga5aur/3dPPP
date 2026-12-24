// SPDX-License-Identifier: AGPL-3.0-only
// A press held on the model while placing spots: told from a click and a
// drag, the palette placed over it, and the spot set in the colour let go on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endSpotHold, holdSpot, startSpots } from '../app/modelMarks'
import { startPair } from '../app/pictureProjection'
import { placeSpotPalette, SPOT_CELL, SPOT_PAD, spotColourAt } from '../core/spotPalette'
import { useColorize } from '../state/colorizeStore'
import { HOLD_MS, HoldPress } from '../../../src/paint/holdPress'

const WINDOW = { w: 1000, h: 800 }

describe('the palette over a held press', () => {
  it('stands above the press, and each colour is found where it is drawn', () => {
    const at = { x: 500, y: 400 }
    for (const count of [1, 5, 8, 9, 40, 255]) {
      const box = placeSpotPalette(at, count, WINDOW)
      for (let i = 0; i < count; i++) {
        const x = box.left + SPOT_PAD + ((i % box.cols) + 0.5) * SPOT_CELL
        const y = box.top + SPOT_PAD + (Math.floor(i / box.cols) + 0.5) * SPOT_CELL
        expect(spotColourAt(box, count, x, y)).toBe(i)
      }
      expect(spotColourAt(box, count, at.x, at.y)).toBe(-1)
    }
    const box = placeSpotPalette(at, 5, WINDOW)
    expect(box.top + SPOT_CELL + 2 * SPOT_PAD).toBeLessThan(at.y)
    // Past the last colour of a row not full.
    const nine = placeSpotPalette(at, 9, WINDOW)
    expect(spotColourAt(nine, 9, nine.left + SPOT_PAD + 1.5 * SPOT_CELL, nine.top + SPOT_PAD + 1.5 * SPOT_CELL)).toBe(-1)
  })

  it('goes below at the top of the window, and stays inside its sides', () => {
    expect(placeSpotPalette({ x: 500, y: 20 }, 5, WINDOW).top).toBeGreaterThan(20)
    expect(placeSpotPalette({ x: 2, y: 400 }, 5, WINDOW).left).toBeGreaterThan(0)
    const right = placeSpotPalette({ x: 999, y: 400 }, 5, WINDOW)
    expect(right.left + right.cols * SPOT_CELL + 2 * SPOT_PAD).toBeLessThan(1000)
  })
})

describe('a spot set by a held press', () => {
  beforeEach(() => {
    useColorize.setState({ palette: ['#ff0000', '#00ff00'], active: 0, projPairs: [], projStep: null, projSpots: [], projWalls: [], projSpotting: false, projSpotHold: null })
  })

  it('takes the colour let go on, which is in hand from then on', () => {
    startSpots()
    holdSpot([1, 2, 3], 10, 20)
    endSpotHold(1)
    const s = useColorize.getState()
    expect(s.projSpots).toEqual([{ model: [1, 2, 3], colour: '#00ff00' }])
    expect(s.active).toBe(1)
    expect(s.projSpotHold).toBeNull()
    expect(s.projSpotting).toBe(true)
  })

  it('is not set when let go off the colours', () => {
    startSpots()
    holdSpot([1, 2, 3], 10, 20)
    endSpotHold(-1)
    expect(useColorize.getState().projSpots).toEqual([])
    expect(useColorize.getState().projSpotHold).toBeNull()
  })

  it('leaves the pair being picked as it was', () => {
    startPair()
    const { projPairs, projStep } = useColorize.getState()
    holdSpot([1, 2, 3], 10, 20)
    endSpotHold(0)
    const s = useColorize.getState()
    expect(s.projSpots).toHaveLength(1)
    expect(s.projPairs).toEqual(projPairs)
    expect(s.projStep).toBe(projStep)
  })
})

describe('a press', () => {
  let page: EventTarget
  const open = vi.fn(() => true)
  const close = vi.fn()
  const send = (type: string, x: number, y: number, more: object = {}) =>
    page.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, clientX: x, clientY: y, buttons: 1, ...more }))
  const press = (hold: HoldPress) => hold.begin({ pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent)

  beforeEach(() => {
    vi.useFakeTimers()
    page = new EventTarget()
    vi.stubGlobal('window', page)
    open.mockClear()
    close.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('held opens, and closes where it is let go', () => {
    const hold = new HoldPress({ open, close })
    press(hold)
    send('pointerdown', 100, 100) // its own, on its way up the page
    vi.advanceTimersByTime(HOLD_MS)
    expect(open).toHaveBeenCalledWith(100, 100)
    send('pointermove', 120, 60)
    expect(hold.spent()).toBe(false)
    send('pointerup', 130, 50, { buttons: 0 })
    expect(close).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledWith({ x: 130, y: 50 })
  })

  it('let go soon, dragged, or joined by a second finger, does not open', () => {
    const hold = new HoldPress({ open, close })
    press(hold)
    send('pointerup', 100, 100, { buttons: 0 })
    press(hold)
    send('pointermove', 110, 100)
    press(hold)
    send('pointerdown', 200, 200, { pointerId: 2 })
    vi.advanceTimersByTime(HOLD_MS * 2)
    expect(open).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('given up with Escape sets nothing, and letting go after is no click', () => {
    const hold = new HoldPress({ open, close })
    press(hold)
    vi.advanceTimersByTime(HOLD_MS)
    send('keydown', 0, 0, { key: 'Escape' })
    expect(close).toHaveBeenCalledWith(null)
    expect(hold.spent()).toBe(true)
    send('pointerup', 100, 100, { buttons: 0 })
    expect(hold.spent()).toBe(false)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
