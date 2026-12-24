// SPDX-License-Identifier: AGPL-3.0-only
// The patches of a picture, and a patch's colour taken in hand.
import { describe, expect, it } from 'vitest'
import { patchShareAt, pictureRegion, picturePatches, pixelLabels } from '../core/pictureRegions'
import { pairKeeps, pickRegion, setRegionPick } from '../app/pictureProjection'
import { useColorize } from '../state/colorizeStore'

/** 6 × 2: red, blue, red | red, blue, blue — two red patches, one blue. */
function picture() {
  const R = [255, 0, 0, 255], B = [0, 0, 255, 255]
  const px = [R, B, R, R, B, B, R, B, R, R, B, B].flat()
  return Uint8Array.from(px)
}

describe('the patches of a picture', () => {
  const labels = pixelLabels(picture(), 6, 2, ['#ff0000', '#0000ff'])

  it('reads each pixel in the palette', () => {
    expect(Array.from(labels)).toEqual([1, 2, 1, 1, 2, 2, 1, 2, 1, 1, 2, 2])
  })

  it('gives the pixels of one colour joined to the one clicked, edge to edge', () => {
    const left = pictureRegion(labels, 6, 2, 0.5, 0.5)!
    expect(left.pixels).toBe(2)
    expect(Array.from(left.mask)).toEqual([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0])
    expect(pictureRegion(labels, 6, 2, 2.5, 1.5)!.pixels).toBe(4)
    expect(pictureRegion(labels, 6, 2, -1, 0)).toBeNull()
  })
})

describe('a patch’s colour taken in hand', () => {
  it('adds the colour to the palette, takes it in hand and arms the Part tool', () => {
    useColorize.setState({
      projPicture: { name: 'p.png', url: 'blob:x', rgba: picture(), cols: 6, rows: 2 },
      projColours: 2,
      projUsePalette: false,
      palette: ['#00ff00'],
      tool: 'brush',
    })
    setRegionPick(true)
    pickRegion(1.5 / 6, 0.5)
    const s = useColorize.getState()
    expect(s.palette).toHaveLength(2)
    expect(s.active).toBe(1)
    expect(s.tool).toBe('part')
    expect(s.projRegion?.mask.reduce((a, b) => a + b, 0)).toBe(2)
    setRegionPick(false)
    expect(useColorize.getState().projRegion).toBeNull()
  })
})

describe('how much of the figure a colour covers', () => {
  /** 100 × 100: white round a brown figure, x and y 10–90, with a small red
   *  tie, 4 × 4, at 50, 50, and one stray red pixel in the brown at 20, 20. */
  function figure() {
    const cols = 100, rows = 100
    const rgba = new Uint8ClampedArray(cols * rows * 4)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const inside = i >= 10 && i < 90 && j >= 10 && j < 90
        const tie = i >= 48 && i < 52 && j >= 48 && j < 52
        const stray = i === 20 && j === 20
        const c = tie || stray ? [255, 0, 0] : inside ? [139, 69, 19] : [255, 255, 255]
        rgba.set([...c, 255], (j * cols + i) * 4)
      }
    return { rgba, cols, rows }
  }

  it('reads a large patch large and a small one small, a stray pixel as what is round it', () => {
    const { rgba, cols, rows } = figure()
    const labels = pixelLabels(rgba, cols, rows, ['#ffffff', '#8b4513', '#ff0000'])
    // The background left out, as the picture's colours leave it.
    for (let p = 0; p < labels.length; p++) if (labels[p] === 1) labels[p] = 0
    const patches = picturePatches(labels, cols, rows)
    expect(patches.figure).toBe(80 * 80)
    expect(patchShareAt(patches, labels, cols, rows, 0.3, 0.3)).toBeGreaterThan(0.9)
    expect(patchShareAt(patches, labels, cols, rows, 0.5, 0.5)).toBeLessThan(0.01)
    expect(patchShareAt(patches, labels, cols, rows, 0.205, 0.205)).toBeGreaterThan(0.9)
  })

  it('has a pair on a small patch keep to its part, unless set by hand', () => {
    const { rgba, cols, rows } = figure()
    useColorize.setState({ projUsePalette: true, palette: ['#ffffff', '#8b4513', '#ff0000'], projKeepShare: 0.03, projGroups: null })
    // A pair on the brown and one on the tie, as the areas are read by.
    const pairs = [
      { picture: [0.3, 0.3] as [number, number], model: [0, 0, 0] as [number, number, number] },
      { picture: [0.5, 0.5] as [number, number], model: [1, 0, 0] as [number, number, number] },
    ]
    const sheet = { picture: { name: 'f.png', url: 'blob:figure', rgba, cols, rows }, groups: null, pairs }
    expect(pairKeeps(sheet, { picture: [0.5, 0.5], model: [0, 0, 0] })).toEqual({ keep: true, auto: true })
    expect(pairKeeps(sheet, { picture: [0.3, 0.3], model: [0, 0, 0] })).toEqual({ keep: false, auto: true })
    expect(pairKeeps(sheet, { picture: [0.5, 0.5], model: [0, 0, 0], keep: false })).toEqual({ keep: false, auto: false })
    expect(pairKeeps(sheet, { picture: [0.3, 0.3], model: [0, 0, 0], keep: true })).toEqual({ keep: true, auto: false })
    useColorize.setState({ projKeepShare: 0 })
    expect(pairKeeps(sheet, { picture: [0.5, 0.5], model: [0, 0, 0] }).keep).toBe(false)
    useColorize.setState({ projKeepShare: 0.03, projUsePalette: false })
  })

  it('counts lit fur with the shaded fur when their pairs paint one colour, though its colour alone is a thin strip', () => {
    // 100 × 100, white round a figure 10–89: shaded fur on its left half;
    // on its right, skin, but for a strip of lit fur, 40 × 2, touching the
    // shaded fur — a pink near the skin's; and a red tie, 4 × 4, in the fur.
    const cols = 100, rows = 100
    const rgba = new Uint8ClampedArray(cols * rows * 4)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const inside = i >= 10 && i < 90 && j >= 10 && j < 90
        const c = !inside
          ? [255, 255, 255]
          : i >= 28 && i < 32 && j >= 28 && j < 32
            ? [255, 0, 0]
            : i < 50
              ? [100, 50, 40]
              : j === 20 || j === 21
                ? [210, 130, 126]
                : [225, 150, 140]
        rgba.set([...c, 255], (j * cols + i) * 4)
      }
    const at = (u: number, v: number, colour: `#${string}`) => ({ picture: [u, v] as [number, number], model: [u, v, 0] as [number, number, number], colour })
    const pairs = [at(0.2, 0.5, '#643228'), at(0.7, 0.205, '#643228'), at(0.7, 0.7, '#e1968c'), at(0.3, 0.3, '#ff0000')]
    useColorize.setState({ projUsePalette: false, projColours: 4, projKeepShare: 0.03, projGroups: null })
    const sheet = { picture: { name: 'lit.png', url: 'blob:lit', rgba, cols, rows }, groups: null, pairs }
    // The lit strip alone is 80 of the figure's 6400 pixels, under 3 %: by
    // its pairs it is part of the fur, and spreads.
    expect(pairKeeps(sheet, pairs[1]).keep).toBe(false)
    expect(pairKeeps(sheet, pairs[2]).keep).toBe(false)
    expect(pairKeeps(sheet, pairs[3]).keep).toBe(true)
  })
})