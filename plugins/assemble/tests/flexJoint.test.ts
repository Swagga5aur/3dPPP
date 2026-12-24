// SPDX-License-Identifier: AGPL-3.0-only
// The flexible joint on a painted bar lying on the bed: two closed pieces
// that never touch, at rest or swung as far as asked; linked, so neither
// pulls off the other; flat on the bed; and the joints of a chain kept whole
// by the cuts after them.
import { beforeAll, describe, expect, it } from 'vitest'
import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d'
import { planeFace, facePoint } from '../core/cutFace'
import { cutByPlane, cutByRing, type CutResult } from '../core/cutSolid'
import { fitJoint, jointFrame, type Flex } from '../core/flexJoint'
import { linkedGroups, merged } from '../core/linked'
import { openEdges, type PieceMesh } from '../core/pieceMesh'
import type { Vec3 } from '../../../src/core/types'

let wasm: ManifoldToplevel
/** The joint most of the tests look at: a bar 24 x 20 cut at its middle. */
let usual: CutResult
beforeAll(async () => {
  wasm = await Module()
  wasm.setup()
  usual = cut(bar(60, 24, 20), 30)
})

const read = (s: Manifold, label: number): PieceMesh => {
  const m = s.getMesh()
  return { positions: Float32Array.from(m.vertProperties), indices: Uint32Array.from(m.triVerts), labels: new Uint8Array(m.triVerts.length / 3).fill(label) }
}
/** A bar along X from 0, `w` wide, standing on z 0. */
const bar = (l: number, w: number, h: number) => read(wasm.Manifold.cube([l, w, h]).translate([0, -w / 2, 0]), 1)
const solid = (p: PieceMesh) => {
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: p.positions, triVerts: p.indices })
  mesh.merge()
  return new wasm.Manifold(mesh)
}
const flexAt = (p: PieceMesh, x: number, gap = 0.7, bend = 20): Flex => {
  const face = planeFace(p.positions, p.indices, [x, 0, 0], [1, 0, 0])
  return { gap, bend, axis: [1, 0, 0], tries: fitJoint(face, gap, null, null) }
}
const cut = (p: PieceMesh, x: number, gap?: number, bend?: number): CutResult => cutByPlane(wasm, p, [x, 0, 0], [1, 0, 0], null, 'around', flexAt(p, x, gap, bend))
/** How much of the + piece lies in the − one, the + moved first. */
const clash = (c: CutResult, move: (m: Manifold) => Manifold) => solid(c.minus).intersect(move(solid(c.plus))).volume()
/** Swung about the upright line through the flat ring's middle. */
const swing = (c: CutResult, deg: number) => (m: Manifold) => {
  const [x, y, z] = c.rings!.plus.at
  return m.translate([-x, -y, -z]).rotate([0, 0, deg]).translate([x, y, z])
}

describe('a flexible joint', () => {
  it('makes two closed pieces, each in one, with air between them all round', () => {
    const c = usual
    for (const p of [c.plus, c.minus]) {
      expect(openEdges(p.indices, p.positions.length / 3)).toBe(0)
      expect(solid(p).decompose()).toHaveLength(1)
      expect(p.labels!.every((l) => l === 1)).toBe(true)
    }
    expect(solid(c.minus).minGap(solid(c.plus), 2)).toBeGreaterThan(0.6)
  })

  it('swings as far as asked without touching, and not much further', () => {
    for (const bend of [10, 20, 30]) {
      const c = bend === 20 ? usual : cut(bar(60, 24, 20), 30, 0.7, bend)
      for (const k of [-1, -0.5, 0.5, 1]) expect(clash(c, swing(c, bend * k)), `${bend * k}°`).toBeLessThan(1e-3)
      expect(clash(c, swing(c, bend + 20))).toBeGreaterThan(1)
    }
  })

  it('is linked: pulled any way, it is caught', () => {
    const c = usual
    const pulls: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [1, 0, 1]]
    for (const d of pulls) expect(Math.max(...[1.5, 2.5, 4].map((s) => clash(c, (m) => m.translate([d[0] * s, d[1] * s, d[2] * s])))), `${d}`).toBeGreaterThan(0.5)
  })

  it('stays inside the model and stands flat on the bed', () => {
    const p = bar(60, 24, 20)
    const c = usual
    const whole = solid(p)
    for (const half of [c.plus, c.minus]) {
      expect(solid(half).subtract(whole).volume()).toBeLessThan(1e-3)
      // The fin and the legs reach the bed: a slice just above it holds a
      // part of each piece past the cut.
      const foot = solid(half).trimByPlane([0, 0, -1], -0.2)
      const box = foot.boundingBox()
      expect(half === c.minus ? box.max[0] : -box.min[0]).toBeGreaterThan(half === c.minus ? 31 : -29)
    }
  })

  it('takes a thinner ring on a narrower piece, and says when none fits', () => {
    const wide = usual
    const thin = cut(bar(60, 10, 10), 30, 0.5)
    expect(thin.rings!.plus.r).toBeLessThan(wide.rings!.plus.r)
    expect(clash(thin, swing(thin, 20))).toBeLessThan(1e-3)
    const p = bar(60, 4, 4)
    expect(flexAt(p, 30).tries).toHaveLength(0)
    expect(() => cut(p, 30)).toThrow(/room/i)
  })

  it('makes a chain, each joint kept whole by the next, and refuses to cut through one', () => {
    const first = cut(bar(90, 24, 20), 30)
    const ring = first.rings!.plus
    const second = cutByPlane(wasm, first.plus, [60, 0, 0], [1, 0, 0], null, 'around', flexAt(first.plus, 60), [ring])
    expect(second.held).toEqual(['minus'])
    expect(solid(second.minus).intersect(solid(first.minus)).volume()).toBeLessThan(1e-3)
    expect(() => cutByPlane(wasm, first.plus, [ring.at[0], 0, 0], [1, 0, 0], null, 'around', null, [ring])).toThrow(/joint/)
  })

  it('goes across a slanted cut, and one that lies flat', () => {
    const slant: Vec3 = [Math.cos(0.4), Math.sin(0.4), 0]
    const p = bar(60, 24, 20)
    const run = (q: PieceMesh, origin: Vec3, n: Vec3) => {
      const face = planeFace(q.positions, q.indices, origin, n)
      return cutByPlane(wasm, q, origin, n, null, 'around', { gap: 0.7, bend: 15, axis: n, tries: fitJoint(face, 0.7, null, null) })
    }
    const a = run(p, [30, 0, 0], slant)
    expect(clash(a, swing(a, 15))).toBeLessThan(1e-3)
    const up = read(wasm.Manifold.cylinder(60, 12, 12, 64), 1)
    expect(jointFrame([0, 0, 1]).standing).toBe(false)
    expect(clash(run(up, [0, 0, 30], [0, 0, 1]), (m) => m)).toBe(0)
  })

  it('goes into a ring cut', () => {
    // A bar of three sections: the ring runs round one of its seams.
    const segs = 32, rows = 31
    const pos: number[] = [], idx: number[] = []
    for (let j = 0; j < rows; j++) for (let i = 0; i < segs; i++) pos.push(j * 2, 12 * Math.cos((2 * Math.PI * i) / segs), 12 + 12 * Math.sin((2 * Math.PI * i) / segs))
    const at = (i: number, j: number) => j * segs + (i % segs)
    for (let j = 0; j + 1 < rows; j++) for (let i = 0; i < segs; i++) idx.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1))
    pos.push(0, 0, 12, 60, 0, 12)
    for (let i = 0; i < segs; i++) idx.push(rows * segs, at(i + 1, 0), at(i, 0), rows * segs + 1, at(i, rows - 1), at(i + 1, rows - 1))
    const p: PieceMesh = { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), labels: null }
    const ring = Array.from({ length: segs }, (_, i) => at(i, 15))
    const axis: Vec3 = cutByRing(null, p, ring, null, 'around').plus.positions.reduce((m, v, i) => (i % 3 === 0 ? Math.max(m, v) : m), 0) > 40 ? [1, 0, 0] : [-1, 0, 0]
    const face = planeFace(p.positions, p.indices, [30, 0, 12], axis)
    const c = cutByRing(wasm, p, ring, null, 'around', { gap: 0.7, bend: 20, axis, tries: fitJoint(face, 0.7, null, null) })
    expect(clash(c, swing(c, 20))).toBeLessThan(1e-3)
    expect(openEdges(c.plus.indices, c.plus.positions.length / 3)).toBe(0)
    expect(facePoint(face, 0, 0)[0]).toBe(30)
  })
})

describe('linked pieces in a file', () => {
  it('go together, through however many joints, the others alone', () => {
    const p = (name: string, ...joints: number[]) => ({ name, rings: joints.map((joint) => ({ joint })) })
    const groups = linkedGroups([p('head', 1), p('pin'), p('tail', 2), p('body', 1, 2)])
    expect(groups.map((g) => g.map((x) => x.name))).toEqual([['head', 'body', 'tail'], ['pin']])
  })

  it('are one mesh, each where it is, in its colours', () => {
    const m = merged([usual.minus, usual.plus])
    expect(m.indices.length).toBe(usual.minus.indices.length + usual.plus.indices.length)
    expect(m.labels).toHaveLength(m.indices.length / 3)
    expect(solid(m).decompose()).toHaveLength(2)
    expect(solid(m).volume()).toBeCloseTo(solid(usual.minus).volume() + solid(usual.plus).volume(), 1)
  })
})
