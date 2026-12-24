// SPDX-License-Identifier: AGPL-3.0-only
// The painted scan as a mesh for a file: closed wherever the scan was, with
// no corner left partway along another triangle's edge, the same area in
// each colour as the paint, and a 3MF that says those colours.
import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { paintedMesh, type PaintedMesh } from '../core/paintedMesh'
import { buildColour3mf } from '../core/colour3mf'
import { TrianglePaint } from '../../../src/paint/trianglePaint'

/** A closed box, 2 × 1 × 1, its vertices shared. */
function box(): TrianglePaint {
  const p = [0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0, 0, 0, 1, 2, 0, 1, 2, 1, 1, 0, 1, 1]
  const f = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
  return new TrianglePaint(Float32Array.from(p), Uint32Array.from(f))
}

function area(m: PaintedMesh, t: number): number {
  const v = (i: number) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]
  const [a, b, c] = [v(m.indices[t * 3]), v(m.indices[t * 3 + 1]), v(m.indices[t * 3 + 2])]
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2
}

/** Each directed edge's count: a closed, consistently wound mesh uses every
 *  edge once each way. */
function openEdges(m: PaintedMesh): number {
  const count = new Map<string, number>()
  for (let t = 0; t < m.indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = m.indices[t + e], b = m.indices[t + ((e + 1) % 3)]
      count.set(`${a}>${b}`, (count.get(`${a}>${b}`) ?? 0) + 1)
    }
  }
  let open = 0
  for (const [k, n] of count) {
    const [a, b] = k.split('>')
    if (n !== 1 || count.get(`${b}>${a}`) !== 1) open++
  }
  return open
}

function painted(): TrianglePaint {
  const p = box()
  // Dabs of different sizes, across the box's edges and into its corner,
  // so pieces of different depths meet inside triangles and across them.
  p.paint({ centre: [2, 0.5, 1], radius: 0.4, normal: null, label: 1, finest: 0.03 })
  p.paint({ centre: [1, 0, 0.5], radius: 0.3, normal: null, label: 2, finest: 0.1 })
  p.paint({ centre: [1.2, 0.1, 0.5], radius: 0.15, normal: null, label: 3, finest: 0.01 })
  p.setTriangles([2], 4)
  return p
}

describe('the painted mesh', () => {
  it('stays closed, every corner joined to the triangles beside it', () => {
    const p = painted()
    const m = paintedMesh(p, p.vertexPositions())
    expect(m.indices.length / 3).toBeGreaterThan(12)
    expect(openEdges(m)).toBe(0)
  })

  it('keeps the area, and the area of each colour the paint has', () => {
    const p = painted()
    const m = paintedMesh(p, p.vertexPositions())
    const byLabel = new Map<number, number>()
    let total = 0
    for (let t = 0; t < m.labels.length; t++) {
      const a = area(m, t)
      total += a
      byLabel.set(m.labels[t], (byLabel.get(m.labels[t]) ?? 0) + a)
    }
    expect(total).toBeCloseTo(10, 9)
    // The paint's own pieces of each label, for the same sum.
    const want = new Map<number, number>()
    const pos = p.vertexPositions()
    for (let t = 0; t < p.triangles; t++) {
      const corner = (i: number) => [0, 1, 2].map((k) => pos[p.indices[t * 3 + i] * 3 + k])
      const [A, B, C] = [corner(0), corner(1), corner(2)]
      const place = (w: number[]) => [0, 1, 2].map((k) => A[k] * w[0] + B[k] * w[1] + C[k] * w[2])
      p.forEachPiece(t, (a, b, c, label) => {
        const [x, y, z] = [place(a), place(b), place(c)]
        const u = [y[0] - x[0], y[1] - x[1], y[2] - x[2]], w = [z[0] - x[0], z[1] - x[1], z[2] - x[2]]
        want.set(label, (want.get(label) ?? 0) + Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2)
      })
    }
    for (const [label, a] of want) expect(byLabel.get(label)).toBeCloseTo(a, 9)
  })

  it('leaves a scan with nothing cut as it was', () => {
    const p = box()
    p.setTriangles([0, 1], 3)
    const m = paintedMesh(p, p.vertexPositions())
    expect(Array.from(m.indices)).toEqual(Array.from(p.indices))
    expect(Array.from(m.labels.subarray(0, 3))).toEqual([3, 3, 0])
  })
})

describe('the coloured 3MF', () => {
  it('names a colour for each painted triangle, the used colours only', () => {
    const p = box()
    p.setTriangles([0, 1], 3)
    p.setTriangles([4], 1)
    const m = paintedMesh(p, p.vertexPositions())
    const palette = ['#ff0000', '#00ff00', '#0000ff'] as const
    const { bytes, triangles } = buildColour3mf(m, palette, '#808080', null, 'box', 'Box')
    expect(triangles).toBe(12)
    const model = strFromU8(unzipSync(bytes)['3D/3dmodel.model'])
    expect(model.match(/<m:color /g)?.length).toBe(3)
    expect(model).toContain('<m:color color="#808080"/>')
    expect(model).toContain('<m:color color="#0000FF"/>')
    expect(model).not.toContain('#00FF00')
    expect(model.match(/p1="2"/g)?.length).toBe(2)
    expect(model.match(/p1="1"/g)?.length).toBe(1)
  })
})
