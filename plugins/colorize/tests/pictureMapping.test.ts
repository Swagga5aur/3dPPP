// SPDX-License-Identifier: AGPL-3.0-only
// A picture laid onto a model: the plane of view, the picture placed by
// pairs of points, what is hidden, and the colours laid on.
import { describe, expect, it } from 'vitest'
import { DepthBuffer, fitPicture, projectPicture, ViewPlane, type PicturePair } from '../core/pictureMapping'
import { PictureSampler, plateMesh } from '../core/imagePlate'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import type { Hex } from '../../../src/paint/palette'

const TOP = new ViewPlane({ dir: [0, 0, -1], up: [0, 1, 0] })
const BOX = { x0: 0, y0: -10, x1: 20, y1: 0 }

/** A picture from a function giving each pixel's [r, g, b, a]. */
function picture(cols: number, rows: number, at: (i: number, j: number) => number[]): Uint8Array {
  const out = new Uint8Array(cols * rows * 4)
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.set(at(i, j), (j * cols + i) * 4)
  return out
}

describe('the plane of view', () => {
  it('counts right and down as a picture does, and depth towards the eye', () => {
    expect(TOP.at([1, 2, 0])).toEqual([1, -2])
    expect(TOP.depth([0, 0, 5])).toBeGreaterThan(TOP.depth([0, 0, 0]))
    const side = new ViewPlane({ dir: [0, 1, 0], up: [0, 0, 1] })
    // Looking along +y with z up, +x is to the right (y × z = x).
    expect(side.at([1, 0, 3])[0]).toBeCloseTo(1)
    expect(side.at([1, 0, 3])[1]).toBeCloseTo(-3)
  })
})

describe('the picture placed', () => {
  const near = (a: number[], b: number[]) => {
    expect(a[0]).toBeCloseTo(b[0], 6)
    expect(a[1]).toBeCloseTo(b[1], 6)
  }

  it('round the model’s outline, for want of pairs', () => {
    const f = fitPicture([], BOX, 200, 100)
    near(f([10, -5]), [100, 50])
    near(f([0, -10]), [0, 0])
    near(f([20, 0]), [200, 100])
  })

  it('through every pair: moved by one, turned and sized by two, skewed by three, bent by more', () => {
    const pairs: PicturePair[] = [
      { model: [0, -10], picture: [10, 10] },
      { model: [20, -10], picture: [150, 30] },
      { model: [0, 0], picture: [5, 90] },
      { model: [20, 0], picture: [190, 95] },
      { model: [10, -5], picture: [80, 40] },
    ]
    for (let n = 1; n <= 5; n++) {
      const f = fitPicture(pairs.slice(0, n), BOX, 200, 100)
      for (const p of pairs.slice(0, n)) near(f(p.model), p.picture)
    }
    // Two pairs keep shapes: a square stays a square, turned and sized.
    const two = fitPicture(pairs.slice(0, 2), BOX, 200, 100)
    const [o, x, y] = [two([0, 0]), two([1, 0]), two([0, 1])]
    expect(Math.hypot(x[0] - o[0], x[1] - o[1])).toBeCloseTo(Math.hypot(y[0] - o[0], y[1] - o[1]), 9)
  })
})

describe('what is hidden', () => {
  it('tells the surface in front from one behind it', () => {
    // Two squares, one above the other, seen from above.
    const positions = Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 5, 10, 0, 5, 10, 10, 5, 0, 10, 5])
    const indices = Uint32Array.from([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
    const depth = new DepthBuffer(positions, indices, TOP, 64)
    expect(depth.seen(TOP.at([5, 5, 5]), TOP.depth([5, 5, 5]))).toBe(true)
    expect(depth.seen(TOP.at([5, 5, 0]), TOP.depth([5, 5, 0]))).toBe(false)
  })
})

describe('the picture laid on', () => {
  const palette: Hex[] = ['#ff0000', '#0000ff']
  /** Red on the left, blue on the right. */
  const halves = (left: number[] = [255, 0, 0, 255]) => new PictureSampler(picture(2, 1, (i) => (i === 0 ? left : [0, 0, 255, 255])), 2, 1, palette)

  function plate() {
    const { positions, indices } = plateMesh(4, 2, 20, 10, 2)
    return new TrianglePaint(positions, indices)
  }

  /** Each top triangle's label by where its middle lies: left or right. */
  function topLabels(paint: TrianglePaint) {
    const p = paint.vertexPositions(), f = paint.indices
    const out: { x: number; label: number }[] = []
    for (let t = 0; t < paint.triangles; t++) {
      const z = [0, 1, 2].map((c) => p[f[t * 3 + c] * 3 + 2])
      if (z.some((v) => v < 1.9)) continue
      const x = [0, 1, 2].reduce((s, c) => s + p[f[t * 3 + c] * 3], 0) / 3
      out.push({ x, label: paint.node(t) as number })
    }
    return out
  }

  it('paints what faces the view, and leaves the hidden underside bare', () => {
    const paint = plate()
    const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, TOP)
    projectPicture(paint, { view: TOP, toPicture: fitPicture([], depth.box, 2, 1), sampler: halves(), labels: [0, 1, 2], depth })
    for (const { x, label } of topLabels(paint)) expect(label).toBe(x < 10 ? 1 : 2)
    const p = paint.vertexPositions(), f = paint.indices
    for (let t = 0; t < paint.triangles; t++) {
      const z = [0, 1, 2].map((c) => p[f[t * 3 + c] * 3 + 2])
      if (z.every((v) => v < 0.1)) expect(paint.node(t)).toBe(0)
    }
  })

  it('paints straight through, both sides, when asked', () => {
    const paint = plate()
    const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, TOP)
    projectPicture(paint, { view: TOP, toPicture: fitPicture([], depth.box, 2, 1), sampler: halves(), labels: [0, 1, 2], depth: null })
    const p = paint.vertexPositions(), f = paint.indices
    let bottom = 0
    for (let t = 0; t < paint.triangles; t++) {
      const z = [0, 1, 2].map((c) => p[f[t * 3 + c] * 3 + 2])
      if (z.every((v) => v < 0.1) && paint.node(t) !== 0) bottom++
    }
    expect(bottom).toBe(16)
  })

  it('keeps the colours it had where the picture is see-through', () => {
    const paint = plate()
    for (let t = 0; t < paint.triangles; t++) paint.setTriangles([t], 2 + 1)
    const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, TOP)
    projectPicture(paint, { view: TOP, toPicture: fitPicture([], depth.box, 2, 1), sampler: halves([0, 0, 0, 0]), labels: [0, 1, 2], depth })
    for (const { x, label } of topLabels(paint)) expect(label).toBe(x < 10 ? 3 : 2)
  })

  it('cuts a triangle along the picture’s edge, to the palette labels given', () => {
    // One cell, two triangles: the picture's edge runs through the middle.
    const { positions, indices } = plateMesh(1, 1, 20, 10, 2)
    const paint = new TrianglePaint(positions, indices)
    const depth = new DepthBuffer(positions, indices, TOP)
    projectPicture(paint, { view: TOP, toPicture: fitPicture([], depth.box, 2, 1), sampler: halves(), labels: [0, 5, 7], depth })
    const tops = [0, 1].map((t) => paint.node(t))
    expect(tops.every((n) => Array.isArray(n))).toBe(true)
    const seen = new Set<number>()
    for (const t of [0, 1]) paint.forEachPiece(t, (_a, _b, _c, l) => seen.add(l))
    expect([...seen].sort()).toEqual([5, 7])
  })
})
