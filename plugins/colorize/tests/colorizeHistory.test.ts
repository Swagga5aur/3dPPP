// SPDX-License-Identifier: AGPL-3.0-only
// The paint in the undo history: each change committed is a step that undo
// takes back and redo puts again, on the paint itself.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearHistory, configureHistory, installHistory, redo, undo, useHistory } from '../../../src/state/historyStore'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { commitPaint, registerColorizeHistory } from '../app/colorizeHistory'
import { useColorize } from '../state/colorizeStore'
import { DEFAULT_PALETTE } from '../../../src/paint/palette'

/** Two triangles making the unit square. */
const square = () => new TrianglePaint(Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), Uint32Array.from([0, 1, 2, 0, 2, 3]))

let stops: (() => void)[] = []
beforeEach(() => {
  clearHistory()
  useColorize.setState({ paint: null, saved: null, pending: null, palette: [...DEFAULT_PALETTE], stroking: false })
  // The app's history stands before the plugin registers, as it does once
  // the app is up: the palette's action is wrapped as it registers.
  stops = [configureHistory({}), installHistory(), registerColorizeHistory()].reverse()
})
afterEach(() => stops.forEach((stop) => stop()))

describe('the paint in the undo history', () => {
  it('takes a committed change back, and puts it again', async () => {
    const paint = square()
    useColorize.getState().attach(paint)
    paint.setTriangles([0], 1)
    commitPaint('paint one')
    paint.setTriangles([1], 2)
    commitPaint('paint two')
    expect(useHistory.getState().past.length).toBe(2)

    await undo()
    expect([paint.labelAt(0, [1 / 3, 1 / 3, 1 / 3]), paint.labelAt(1, [1 / 3, 1 / 3, 1 / 3])]).toEqual([1, 0])
    await undo()
    expect(paint.painted).toBe(false)
    await redo()
    await redo()
    expect([paint.labelAt(0, [1 / 3, 1 / 3, 1 / 3]), paint.labelAt(1, [1 / 3, 1 / 3, 1 / 3])]).toEqual([1, 2])
  })

  it('takes a stroke cut into pieces back whole', async () => {
    const paint = square()
    useColorize.getState().attach(paint)
    paint.paint({ centre: [0.5, 0.5, 0], radius: 0.2, normal: null, label: 3, finest: 0.02 })
    commitPaint('dab')
    const pieces = paint.countPieces(0, 2)
    paint.paint({ centre: [0.5, 0.5, 0], radius: 0.45, normal: null, label: 4, finest: 0.02 })
    commitPaint('bigger dab')
    await undo()
    expect(paint.countPieces(0, 2)).toBe(pieces)
    // (0.6, 0.5), inside the first dab.
    expect(paint.labelAt(0, [0.4, 0.1, 0.5])).toBe(3)
  })

  it('records a colour of the palette changed as a step', async () => {
    useColorize.getState().setColour(0, '#000000')
    expect(useHistory.getState().past.length).toBe(1)
    await undo()
    expect(useColorize.getState().palette[0]).toBe(DEFAULT_PALETTE[0])
  })

  it('records nothing when nothing changed', () => {
    useColorize.getState().attach(square())
    commitPaint('nothing')
    expect(useHistory.getState().past.length).toBe(0)
  })

  it('moves nothing under a stroke under way', async () => {
    const paint = square()
    useColorize.getState().attach(paint)
    paint.setTriangles([0], 1)
    commitPaint('paint')
    useColorize.setState({ stroking: true })
    await undo()
    expect(paint.painted).toBe(true)
  })

  it('puts back a step taken before the paint was read off the scan, once it is', async () => {
    useColorize.getState().attach(square())
    useColorize.getState().paint!.setTriangles([0, 1], 5)
    commitPaint('paint both')
    const saved = useColorize.getState().saved
    useColorize.getState().attach(null)
    useColorize.getState().restore(saved)
    const fresh = square()
    useColorize.getState().attach(fresh)
    expect(fresh.labelAt(1, [1 / 3, 1 / 3, 1 / 3])).toBe(5)
  })

  it('does not put a snapshot back on other triangles', () => {
    useColorize.getState().attach(square())
    useColorize.getState().paint!.setTriangles([0], 5)
    commitPaint('paint')
    const saved = useColorize.getState().saved!
    const other = new TrianglePaint(Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), Uint32Array.from([0, 1, 3, 1, 2, 3]))
    expect(other.restore(saved)).toBe(false)
    expect(other.painted).toBe(false)
  })
})
