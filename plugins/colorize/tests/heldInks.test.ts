// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest'
import { captureColorize, joinColour, removeColour } from '../app/colorizeHistory'
import { partPlateColour, setPlateColours, togglePlateLock } from '../app/imagePlate'
import { keepFileColours } from '../app/openColoured'
import { fileColours } from '../core/fileColours'
import { isLocked } from '../core/heldInks'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { useColorize } from '../state/colorizeStore'

// Three oranges, two blues, a white and a small yellow, the largest first.
const RGB = [0xf0a050, 0xe09040, 0xd08030, 0x2060a0, 0x3070b0, 0xffffff, 0xffe000]
const AREAS = [20, 16, 12, 10, 8, 4, 0.5]
const HEX = RGB.map((c) => '#' + c.toString(16).padStart(6, '0'))
const positions = new Float32Array(AREAS.flatMap((a, i) => [i * 10, 0, 0, i * 10 + 2, 0, 0, i * 10, a, 0]))
const indices = Uint32Array.from({ length: RGB.length * 3 }, (_, i) => i)

describe('fewer colours, those settled by hand held', () => {
  let paint: TrianglePaint
  const worn = () => RGB.map((_, t) => useColorize.getState().palette[(paint.node(t) as number) - 1] ?? null)
  const place = (hex: string) => useColorize.getState().palette.indexOf(hex)
  beforeEach(() => {
    paint = new TrianglePaint(positions, indices)
    useColorize.getState().attach(null)
    useColorize.getState().attach(paint)
    const file = fileColours('file:held', Int32Array.from(RGB), positions, indices)!
    useColorize.setState({ platePicture: null, plate: null, fileColours: { ...file, found: 7, missed: 0 }, fileAsk: true })
    keepFileColours()
    expect(worn()).toEqual(HEX)
  })

  it('joins several colours into the one in hand at once', () => {
    useColorize.getState().setActive(place(HEX[0]))
    joinColour([place(HEX[1]), place(HEX[2])], place(HEX[0]))
    const { palette, active } = useColorize.getState()
    expect(worn()).toEqual([HEX[0], HEX[0], HEX[0], ...HEX.slice(3)])
    expect(palette.length).toBe(5)
    expect(palette[active]).toBe(HEX[0])
    partPlateColour(active)
    expect(worn()).toEqual(HEX)
  })

  it('holds what was joined, whatever the number, and can still part it', () => {
    joinColour(place(HEX[3]), place(HEX[0])) // an odd pair, chosen by hand
    setPlateColours(3)
    expect(worn()[0]).toBe(HEX[0])
    expect(worn()[3]).toBe(HEX[0])
    expect(new Set(worn()).size).toBe(3)
    setPlateColours(7)
    // All the file has, but for the two joined.
    expect(useColorize.getState().palette.length).toBe(6)
    expect(worn()).toEqual([HEX[0], HEX[1], HEX[2], HEX[0], ...HEX.slice(4)])
    partPlateColour(place(HEX[0]))
    expect(worn()).toEqual(HEX)
  })

  it('holds a locked colour, small as it is, in the colour it was given', () => {
    useColorize.getState().setColour(place(HEX[6]), '#ffee00')
    togglePlateLock(place('#ffee00'))
    setPlateColours(3)
    expect(worn()[6]).toBe('#ffee00')
    expect(worn().filter((h) => h === '#ffee00').length).toBe(1)
    expect(new Set(worn()).size).toBe(3)
    const { plate } = useColorize.getState()
    expect(isLocked(plate!, place('#ffee00'))).toBe(true)
    togglePlateLock(place('#ffee00'))
    expect(isLocked(useColorize.getState().plate!, place('#ffee00'))).toBe(false)
  })

  it('goes no lower than what is held, the rest taking the nearest of it', () => {
    togglePlateLock(place(HEX[0]))
    togglePlateLock(place(HEX[3]))
    setPlateColours(1)
    expect(useColorize.getState().palette).toEqual([HEX[0], HEX[3]])
    expect(worn().slice(0, 5)).toEqual([HEX[0], HEX[0], HEX[0], HEX[3], HEX[3]])
    setPlateColours(7)
    expect(worn()).toEqual(HEX)
  })

  it('leaves out what was left out', () => {
    removeColour(place(HEX[5]))
    setPlateColours(3)
    expect(worn()[5]).toBeNull()
    expect(useColorize.getState().palette.length).toBe(3)
  })

  it('locks as a step that can be undone', () => {
    const before = captureColorize()
    togglePlateLock(0)
    expect(captureColorize()).not.toBe(before)
    useColorize.getState().restore(before.paint, before.palette, before.plate)
    expect(isLocked(useColorize.getState().plate!, 0)).toBe(false)
  })
})
