// SPDX-License-Identifier: AGPL-3.0-only
// Colours painted by triangle, cut finer where a brush's edge crosses them
// (core/trianglePaint.ts) — on a square of two triangles, the coarsest face
// a CAD export or a slicer writes.
import { describe, expect, it } from 'vitest'
import { buildPieces, closestDist2, markedTriangles, MAX_DEPTH, TriangleGrid, TrianglePaint, vertexNormals, type Dab } from '../../../src/paint/trianglePaint'

/** A 10 × 10 square on the XY plane, facing +Z, as two triangles. */
const square = () => ({
  positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]),
  indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
})

const dab = (over: Partial<Dab>): Dab => ({ centre: [5, 5, 0], radius: 2, normal: [0, 0, 1], label: 1, finest: 0.1, ...over })

/** The area painted with each label, summed over the pieces. */
function paintedArea(paint: TrianglePaint, positions: Float32Array, indices: Uint32Array): Map<number, number> {
  const area = new Map<number, number>()
  for (let tri = 0; tri < paint.triangles; tri++) {
    const p = (k: number) => [0, 1, 2].map((d) => positions[indices[tri * 3 + k] * 3 + d])
    const [a, b, c] = [p(0), p(1), p(2)]
    const whole = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
    paint.forEachPiece(tri, (x, y, z, label) => {
      // A piece's share of its triangle: the determinant of its barycentric corners.
      const share = Math.abs(x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]))
      area.set(label, (area.get(label) ?? 0) + share * whole)
    })
  }
  return area
}

describe('a dab of the brush', () => {
  it('cuts the two triangles of a square into a disc the brush\'s size, its edge as fine as asked', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    const changed = paint.paint(dab({}))
    expect(changed.sort()).toEqual([0, 1])
    expect(paint.painted).toBe(true)
    const area = paintedArea(paint, positions, indices).get(1)!
    // π r² = 12.566; the pieces along the edge are a tenth across.
    expect(area).toBeGreaterThan(Math.PI * 4 * 0.93)
    expect(area).toBeLessThan(Math.PI * 4 * 1.07)
  })

  it('paints a whole triangle with a single label, and joins its pieces again when painted over', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({}))
    expect(typeof paint.node(0)).not.toBe('number')
    // A ball that holds the whole square: every piece one label again.
    paint.paint(dab({ radius: 20 }))
    expect(paint.node(0)).toBe(1)
    expect(paint.node(1)).toBe(1)
  })

  it('erases with label 0, and leaves nothing painted after erasing all of it', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({}))
    paint.paint(dab({ label: 0, radius: 20 }))
    expect(paint.painted).toBe(false)
    expect(paint.node(0)).toBe(0)
  })

  it('leaves triangles alone that the ball does not reach, or that face away from the brush', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    expect(paint.paint(dab({ centre: [50, 50, 0] }))).toEqual([])
    expect(paint.paint(dab({ normal: [0, 0, -1] }))).toEqual([])
    expect(paint.painted).toBe(false)
  })

  it('changes nothing when the colour laid down is the colour there', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({}))
    expect(paint.paint(dab({}))).toEqual([])
  })

  it('cuts no deeper than its limit, however fine it is asked to', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({ finest: 1e-9 }))
    let deepest = 0
    const depth = (node: unknown, d: number): void => {
      if (Array.isArray(node)) node.forEach((k) => depth(k, d + 1))
      else deepest = Math.max(deepest, d)
    }
    depth(paint.node(0), 0)
    expect(deepest).toBeLessThanOrEqual(MAX_DEPTH)
  })

  it('follows the triangles when the vertices move, the colours staying on them', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({}))
    const moved = positions.map((x, i) => (i % 3 === 2 ? x + 100 : x))
    paint.setPositions(moved)
    expect(paint.painted).toBe(true)
    // The grid is built again on the moved vertices: a dab where the square now is lands.
    expect(paint.paint(dab({ centre: [1, 1, 100], label: 2 })).length).toBeGreaterThan(0)
  })
})

/** A closed 10 mm box, twelve triangles facing out. */
const box = () => ({
  positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10]),
  indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]),
})
const middle: [number, number, number] = [1 / 3, 1 / 3, 1 / 3]

describe('the fill', () => {
  it('stops at sharp edges when asked: one face of a box', () => {
    const { positions, indices } = box()
    const paint = new TrianglePaint(positions, indices)
    expect(paint.fill(2, middle, 1, 30).sort()).toEqual([2, 3])
  })

  it('goes round every edge with no limit: the whole box', () => {
    const { positions, indices } = box()
    const paint = new TrianglePaint(positions, indices)
    expect(paint.fill(2, middle, 1, null).length).toBe(12)
  })

  it('replaces only the colour clicked, and only where it is joined to the spot', () => {
    const { positions, indices } = box()
    const paint = new TrianglePaint(positions, indices)
    paint.setTriangles([2, 3, 0, 1], 1) // top and bottom red, not touching each other
    paint.fill(2, middle, 2, null)
    expect([2, 3].map((t) => paint.node(t))).toEqual([2, 2])
    expect([0, 1].map((t) => paint.node(t))).toEqual([1, 1])
    expect(paint.node(4)).toBe(0)
  })

  it('stops at a ring the brush painted, and fills the disc inside on its own', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({ centre: [3, 3, 0], radius: 1.5 }))
    paint.paint(dab({ centre: [7, 7, 0], radius: 1.5 }))
    // The bare surface round both discs, from a corner.
    paint.fill(0, [0.98, 0.01, 0.01], 2, null)
    const disc = Math.PI * 1.5 * 1.5
    let area = paintedArea(paint, positions, indices)
    expect(area.get(2)!).toBeCloseTo(100 - 2 * disc, 0)
    expect(area.get(1)!).toBeCloseTo(2 * disc, 0)
    // One disc only, clicked near its middle on the triangle under the click
    // (the first, below the diagonal): the other disc keeps its colour.
    const tri = 0
    const at = barycentricOn(positions, indices, tri, [3.2, 2.8, 0])
    paint.fill(tri, at, 3, null)
    area = paintedArea(paint, positions, indices)
    expect(area.get(3)!).toBeCloseTo(disc, 0)
    expect(area.get(1)!).toBeCloseTo(disc, 0)
    expect(area.get(2)!).toBeCloseTo(100 - 2 * disc, 0)
  })

  it('changes nothing when the colour clicked is the colour in hand', () => {
    const { positions, indices } = box()
    const paint = new TrianglePaint(positions, indices)
    expect(paint.fill(2, middle, 0, null)).toEqual([])
  })

  it('reads the label at a place on a triangle', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({ centre: [3, 3, 0], radius: 1.5 }))
    expect(paint.labelAt(0, barycentricOn(positions, indices, 0, [3.2, 2.8, 0]))).toBe(1)
    expect(paint.labelAt(0, [0.98, 0.01, 0.01])).toBe(0)
  })
})

/** The weights of triangle `tri`'s corners at a point on the XY plane. */
function barycentricOn(positions: Float32Array, indices: Uint32Array, tri: number, p: [number, number, number]): [number, number, number] {
  const c = [0, 1, 2].map((k) => [positions[indices[tri * 3 + k] * 3], positions[indices[tri * 3 + k] * 3 + 1]])
  const d = (c[1][1] - c[2][1]) * (c[0][0] - c[2][0]) + (c[2][0] - c[1][0]) * (c[0][1] - c[2][1])
  const u = ((c[1][1] - c[2][1]) * (p[0] - c[2][0]) + (c[2][0] - c[1][0]) * (p[1] - c[2][1])) / d
  const v = ((c[2][1] - c[0][1]) * (p[0] - c[2][0]) + (c[0][0] - c[2][0]) * (p[1] - c[2][1])) / d
  return [u, v, 1 - u - v]
}

describe('whole triangles', () => {
  it('take a label, their pieces going with it, and say which changed', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.paint(dab({}))
    expect(paint.setTriangles([0, 7], 3)).toEqual([0])
    expect(paint.node(0)).toBe(3)
    expect(paint.setTriangles([0], 3)).toEqual([])
  })

  it('take other labels when a colour leaves the palette, pieces too', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.setTriangles([0], 3)
    paint.setNode(1, [2, 1, 3, 3])
    // Colour 2 out: label 2 bare, 3 down to 2.
    expect(paint.relabel([0, 1, 0, 2])).toEqual([0, 1])
    expect(paint.node(0)).toBe(2)
    expect(paint.node(1)).toEqual([0, 1, 2, 2])
  })

  it('are the ones marked at every corner', () => {
    expect(markedTriangles(square().indices, Uint32Array.from([0, 1, 2]), 4)).toEqual([0])
    expect(markedTriangles(square().indices, Uint32Array.from([0, 2]), 4)).toEqual([])
  })
})

describe('the pieces drawn', () => {
  it('lie on the triangle, three corners each, facing as the square does', () => {
    const { positions, indices } = square()
    const paint = new TrianglePaint(positions, indices)
    paint.setTriangles([0], 2)
    const pieces = buildPieces(paint, vertexNormals(positions, indices), 0, 2)
    expect(pieces.labels).toEqual(Uint8Array.from([2, 2, 2]))
    expect([...pieces.positions]).toEqual([0, 0, 0, 10, 0, 0, 10, 10, 0])
    for (let v = 0; v < 3; v++) expect([...pieces.normals.slice(v * 3, v * 3 + 3)]).toEqual([0, 0, 1])
  })

  it('are none for bare triangles', () => {
    const { positions, indices } = square()
    const pieces = buildPieces(new TrianglePaint(positions, indices), vertexNormals(positions, indices), 0, 2)
    expect(pieces.positions.length).toBe(0)
  })
})

describe('the helpers', () => {
  it('measure the distance to a triangle from inside, beside an edge and past a corner', () => {
    const a: [number, number, number] = [0, 0, 0]
    const b: [number, number, number] = [4, 0, 0]
    const c: [number, number, number] = [0, 4, 0]
    expect(closestDist2([1, 1, 3], a, b, c)).toBeCloseTo(9)
    expect(closestDist2([2, -2, 0], a, b, c)).toBeCloseTo(4)
    expect(closestDist2([-3, -4, 0], a, b, c)).toBeCloseTo(25)
  })

  it('find each triangle near a box once', () => {
    const { positions, indices } = square()
    const grid = new TriangleGrid(positions, indices)
    expect(grid.query([0, 0, -1], [10, 10, 1]).sort()).toEqual([0, 1])
    expect(grid.query([20, 20, 20], [30, 30, 30]).length).toBeLessThanOrEqual(2)
  })
})
