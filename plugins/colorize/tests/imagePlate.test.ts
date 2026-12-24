// SPDX-License-Identifier: AGPL-3.0-only
// A flat part made from a picture: its colours brought down to a few, a
// closed plate, and each pixel's colour on the top above it.
import { beforeEach, describe, expect, it } from 'vitest'
import { PictureSampler, paintPlate, plateMesh, quantise } from '../core/imagePlate'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { paintedMesh } from '../core/paintedMesh'
import { applyPlate, partPlateColour, setPlateColours, takePlateColour } from '../app/imagePlate'
import { captureColorize, joinColour, removeColour } from '../app/colorizeHistory'
import { useColorize } from '../state/colorizeStore'
import type { Hex } from '../../../src/paint/palette'

const RED_BLUE: Hex[] = ['#ff0000', '#0000ff']

/** An 8 × 8 picture: a red disc of radius 2.5 pixels on blue. */
function disc() {
  return picture(8, 8, (i, j) => (Math.hypot(i + 0.5 - 4, j + 0.5 - 4) < 2.5 ? [255, 0, 0, 255] : [0, 0, 255, 255]))
}

/** The area a label covers on a painted plate's top, as a share of it. */
function share(paint: TrianglePaint, label: number, top: number): number {
  const m = paintedMesh(paint, paint.vertexPositions())
  let area = 0
  for (let t = 0; t < m.labels.length; t++) {
    if (m.labels[t] !== label) continue
    const v = (k: number) => [m.positions[m.indices[t * 3 + k] * 3], m.positions[m.indices[t * 3 + k] * 3 + 1]]
    const [a, b, c] = [v(0), v(1), v(2)]
    area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
  }
  return area / top
}

describe('the picture read between its pixels', () => {
  it('gives a pixel’s own colour at its middle, and blends towards the next', () => {
    const s = new PictureSampler(picture(2, 1, (i) => (i === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255])), 2, 1, RED_BLUE)
    expect(s.labelAt(0.25, 0.5)).toBe(1)
    expect(s.labelAt(0.45, 0.5)).toBe(1)
    expect(s.labelAt(0.55, 0.5)).toBe(2)
    expect(s.labelAt(0.75, 0.5)).toBe(2)
  })

  it('leaves see-through places bare', () => {
    const s = new PictureSampler(picture(2, 1, (i) => (i === 0 ? [0, 0, 0, 0] : [0, 0, 255, 255])), 2, 1, RED_BLUE)
    expect(s.labelAt(0.1, 0.5)).toBe(0)
    expect(s.labelAt(0.9, 0.5)).toBe(2)
  })
})

describe('the plate as it is read', () => {
  it('cuts its top finer only along the colours’ edge, which follows the disc, not the pixels', () => {
    // A grid of 2 × 2 cells, 4 pixels each, as the app makes it.
    const { positions, indices } = plateMesh(2, 2, 8, 8, 1)
    const paint = new TrianglePaint(positions, indices)
    paintPlate(paint, new PictureSampler(disc(), 8, 8, RED_BLUE), 4)
    // The 16 pixels the disc is drawn in, about: their corners rounded off.
    expect(share(paint, 1, 64)).toBeGreaterThan(14 / 64)
    expect(share(paint, 1, 64)).toBeLessThan(16 / 64)
    expect(share(paint, 1, 64) + share(paint, 2, 64)).toBeCloseTo(1, 6)
    // At the outer corner of the disc's corner pixel the pixels say red; the
    // rounded edge passes inside it.
    expect(new PictureSampler(disc(), 8, 8, RED_BLUE).labelAt(2.05 / 8, 2.05 / 8)).toBe(2)
    // Cut only where the edge runs: some of the top's triangles stay whole.
    let whole = 0
    for (let t = 0; t < paint.triangles; t++) if (typeof paint.node(t) === 'number' && paint.node(t) !== 0) whole++
    expect(whole).toBeGreaterThan(0)
    // The bottom and sides are left bare.
    for (let t = 0; t < paint.triangles; t++) {
      const z = (k: number) => positions[indices[t * 3 + k] * 3 + 2]
      if (z(0) + z(1) + z(2) < 3) expect(paint.node(t)).toBe(0)
    }
  })

  it('is painted from its picture, with the picture’s colours, once', () => {
    const { positions, indices } = plateMesh(2, 2, 20, 20, 2)
    const paint = new TrianglePaint(positions, indices)
    useColorize.setState({ pendingPlate: { sampler: new PictureSampler(disc(), 8, 8, RED_BLUE), palette: RED_BLUE, depth: 3, triangles: indices.length / 3 }, paint })
    expect(applyPlate(paint)).toBe(true)
    expect(useColorize.getState().palette).toEqual(RED_BLUE)
    expect(useColorize.getState().pendingPlate).toBeNull()
    expect(useColorize.getState().saved?.paintedCount).toBe(8)
    expect(applyPlate(paint)).toBe(false)
  })

  it('lets the picture go when another mesh is read instead', () => {
    const paint = new TrianglePaint(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), Uint32Array.from([0, 1, 2]))
    useColorize.setState({ pendingPlate: { sampler: new PictureSampler(disc(), 8, 8, RED_BLUE), palette: RED_BLUE, depth: 3, triangles: 99 }, paint })
    expect(applyPlate(paint)).toBe(false)
    expect(paint.painted).toBe(false)
    expect(useColorize.getState().pendingPlate).toBeNull()
  })
})

/** A picture from a function giving each pixel's [r, g, b, a]. */
function picture(cols: number, rows: number, at: (i: number, j: number) => number[]): Uint8Array {
  const out = new Uint8Array(cols * rows * 4)
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.set(at(i, j), (j * cols + i) * 4)
  return out
}

describe('the picture’s colours brought down', () => {
  it('finds the few colours of a picture with a little noise in them', () => {
    // Left half red, right half blue, a top-right quarter yellow, each a
    // little uneven, as a photo or a scaled picture is.
    const px = picture(20, 20, (i, j) => {
      const n = ((i * 7 + j * 13) % 5) - 2
      if (i >= 10 && j < 10) return [240 + n, 220 + n, 30 + n, 255]
      return i < 10 ? [200 + n, 20, 20, 255] : [20, 30, 200 + n, 255]
    })
    const q = quantise(px, 20, 20, 3)
    expect(q.palette.length).toBe(3)
    // The most common first: red, half the picture.
    expect(q.palette[0].slice(1, 3)).toMatch(/^c[6-9a]/)
    const red = q.labels[0], yellow = q.labels[15], blue = q.labels[15 * 20 + 15]
    expect(new Set([red, yellow, blue]).size).toBe(3)
    expect(q.labels[5 * 20 + 9]).toBe(red)
    expect(q.labels[19 * 20 + 10]).toBe(blue)
  })

  it('leaves see-through pixels bare, and uses no more colours than there are', () => {
    const px = picture(4, 4, (i) => (i < 2 ? [0, 0, 0, 0] : [10, 200, 10, 255]))
    const q = quantise(px, 4, 4, 6)
    expect(q.palette.length).toBe(1)
    expect(q.labels[0]).toBe(0)
    expect(q.labels[3]).toBe(1)
  })
})

describe('the plate', () => {
  it('is closed, every edge met by two triangles wound the other way', () => {
    const { indices } = plateMesh(5, 3, 50, 30, 2)
    const count = new Map<string, number>()
    for (let t = 0; t < indices.length; t += 3)
      for (let e = 0; e < 3; e++) {
        const k = `${indices[t + e]}>${indices[t + ((e + 1) % 3)]}`
        count.set(k, (count.get(k) ?? 0) + 1)
      }
    for (const [k, n] of count) {
      const [a, b] = k.split('>')
      expect(n).toBe(1)
      expect(count.get(`${b}>${a}`)).toBe(1)
    }
    expect(indices.length / 3).toBe(5 * 3 * 4 + 2 * (5 + 3) * 2)
  })

  it('faces out: its volume is width × depth × thickness, not less', () => {
    const { positions: p, indices: f } = plateMesh(4, 4, 10, 20, 3)
    let six = 0
    for (let t = 0; t < f.length; t += 3) {
      const [a, b, c] = [f[t] * 3, f[t + 1] * 3, f[t + 2] * 3]
      six += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
    }
    expect(six / 6).toBeCloseTo(600, 3)
  })

  it('puts the picture’s top at the plate’s far side, wherever the plate was moved', () => {
    // Red over blue, on a plate of 1 × 2 cells.
    const sampler = new PictureSampler(picture(1, 2, (_, j) => (j === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255])), 1, 2, RED_BLUE)
    const { positions, indices } = plateMesh(1, 2, 10, 20, 2)
    // Moved, as opening it may centre it, and its triangles read backwards.
    for (let v = 0; v < positions.length; v += 3) {
      positions[v] -= 15
      positions[v + 1] += 7
      positions[v + 2] -= 1
    }
    const reversed = Uint32Array.from(Array.from(indices).reverse())
    const paint = new TrianglePaint(positions, reversed)
    paintPlate(paint, sampler, 0)
    let red = 0, blue = 0
    for (let t = 0; t < paint.triangles; t++) {
      const label = paint.node(t)
      if (label === 0) continue
      const y = [0, 1, 2].reduce((s, c) => s + positions[reversed[t * 3 + c] * 3 + 1], 0) / 3
      expect(y > 17 ? 1 : 2).toBe(label)
      if (label === 1) red++
      else blue++
    }
    expect([red, blue]).toEqual([2, 2])
  })
})

describe('the palette of a plate, its picture’s colours', () => {
  // Columns of ten: four red, three dark red, two blue, one white.
  const RGB = [[220, 0, 0], [220, 0, 0], [220, 0, 0], [220, 0, 0], [120, 0, 0], [120, 0, 0], [120, 0, 0], [0, 0, 220], [0, 0, 220], [255, 255, 255]]
  const FOUND = ['#dc0000', '#780000', '#0000dc', '#ffffff']
  const px = { rgba: picture(10, 4, (i) => [...RGB[i], 255]), cols: 10, rows: 4 }
  let paint: TrianglePaint
  /** The colour painted, or null for bare, at the middle of each of the ten
   *  columns. */
  const top = () => {
    const { palette } = useColorize.getState()
    return RGB.map((_, i) => {
      const x = i + 0.5
      const t = 4 * i
      const p = paint.vertexPositions(), v = [0, 1, 2].map((k) => paint.indices[t * 3 + k] * 3)
      // Four triangles a cell, the top's first.
      const cx = v.reduce((s, o) => s + p[o], 0) / 3
      expect(Math.abs(cx - x)).toBeLessThan(0.5)
      const label = paint.labelAt(t, [1 / 3, 1 / 3, 1 / 3])
      return label ? palette[label - 1] : null
    })
  }
  const wears = (red: string | null, dark: string | null, blue: string | null, white: string | null) => [red, red, red, red, dark, dark, dark, blue, blue, white]
  beforeEach(() => {
    const { positions, indices } = plateMesh(10, 4, 10, 4, 1)
    paint = new TrianglePaint(positions, indices)
    const plate = { picture: 'p', count: 4, colours: FOUND, of: [0, 1, 2, 3] }
    useColorize.setState({
      paint,
      platePicture: { key: 'p', colour: px, detail: px },
      plateColours: 4,
      pendingPlate: { sampler: new PictureSampler(px.rgba, 10, 4, FOUND), palette: FOUND, plate, depth: 4, triangles: indices.length / 3 },
    })
    expect(applyPlate(paint)).toBe(true)
  })

  it('is found again, and the plate painted in it, as the number of colours changes', () => {
    expect(top()).toEqual(wears(...(FOUND as [string, string, string, string])))
    setPlateColours(2)
    const { palette, plate } = useColorize.getState()
    expect(palette.length).toBe(2)
    expect(plate!.count).toBe(2)
    expect(new Set(top())).toEqual(new Set(palette))
  })

  it('keeps a colour added by hand, and what is painted in it under the plate', () => {
    useColorize.getState().addColour()
    const own = useColorize.getState().palette[4]
    const under = paint.triangles - 1
    paint.setNode(under, 5)
    setPlateColours(2)
    const { palette } = useColorize.getState()
    expect(palette.length).toBe(3)
    expect(palette[2]).toBe(own)
    expect(paint.node(under)).toBe(3)
  })

  it('joins a shade into the colour in hand and parts them, hand painting and a colour changed kept', () => {
    // The first column painted blue by hand.
    paint.setNode(0, 3)
    useColorize.getState().setColour(1, '#990000')
    joinColour(0, 1)
    let s = useColorize.getState()
    expect(s.palette).toEqual(['#990000', '#0000dc', '#ffffff'])
    expect(s.palette[s.active]).toBe('#990000')
    expect(s.plate!.of).toEqual([0, 0, 1, 2])
    const joined = wears('#990000', '#990000', '#0000dc', '#ffffff')
    expect(top()).toEqual(['#0000dc', ...joined.slice(1)])
    partPlateColour(0)
    s = useColorize.getState()
    expect(s.palette.length).toBe(4)
    expect(new Set(s.plate!.of).size).toBe(4)
    expect(top()[0]).toBe('#0000dc')
    expect(top()[1]).not.toBe(top()[5])
  })

  it('leaves a colour out, and takes it again only where the plate is bare', () => {
    removeColour(0)
    expect(useColorize.getState().plate!.of).toEqual([-1, 0, 1, 2])
    expect(top()).toEqual(wears(null, '#780000', '#0000dc', '#ffffff'))
    paint.setNode(0, 2)
    takePlateColour(0)
    expect(useColorize.getState().plate!.of).toEqual([3, 0, 1, 2])
    expect(top()).toEqual(['#0000dc', ...wears('#dc0000', '#780000', '#0000dc', '#ffffff').slice(1)])
  })

  it('goes back with an undo, together with how it stands to the picture', () => {
    const before = captureColorize()
    joinColour(1, 0)
    expect(useColorize.getState().plate!.of).toEqual([0, 0, 1, 2])
    useColorize.getState().restore(before.paint, before.palette, before.plate)
    expect(useColorize.getState().plate!.of).toEqual([0, 1, 2, 3])
    expect(top()).toEqual(wears(...(FOUND as [string, string, string, string])))
  })
})
