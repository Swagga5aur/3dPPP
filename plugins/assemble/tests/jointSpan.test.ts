// SPDX-License-Identifier: AGPL-3.0-only
// A joint of every style with the cut at its start, middle and end: made in the
// piece it should lie in, the cut left where it was drawn, never touching as
// far as it swings, and held when pulled.
import { beforeAll, describe, expect, it } from 'vitest'
import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d'
import type { Vec3 } from '../../../src/core/types'
import { planeFace } from '../core/cutFace'
import { cutByPlane } from '../core/cutSolid'
import { fitJoint, jointPivot, jointRoom, ringsInside, usualGap, usualSpan, type FlexSpan, type FlexStyle, type Inside } from '../core/flexJoint'
import { openEdges, type PieceMesh } from '../core/pieceMesh'

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await Module()
  wasm.setup()
})

const W = 18, H = 16, AT = 30
const read = (s: Manifold): PieceMesh => {
  const m = s.getMesh()
  return { positions: Float32Array.from(m.vertProperties), indices: Uint32Array.from(m.triVerts), labels: null }
}
const solid = (p: PieceMesh) => {
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: p.positions, triVerts: p.indices })
  mesh.merge()
  return new wasm.Manifold(mesh)
}
/** A bar along X from `from` to `to`, the cut across it at 30. */
const bar = (from = 0, to = 60) => read(wasm.Manifold.cube([to - from, W, H]).translate([from, -W / 2, 0]))
const insideBar = (from = 0, to = 60): Inside => (x, y, z) => x > from && x < to && Math.abs(y) < W / 2 && z > 0 && z < H
const X: Vec3 = [1, 0, 0]

function make(style: FlexStyle, span: FlexSpan, { gap = 0.6, bend = 20, size = 1.6 as number | null, turn = 0, from = 0, to = 60 } = {}) {
  const p = bar(from, to)
  const face = planeFace(p.positions, p.indices, [AT, 0, 0], X)
  const tries = fitJoint(face, gap, null, size, turn, (q) => ringsInside(insideBar(from, to), q, X, gap), style, span)
  const c = cutByPlane(wasm, p, [AT, 0, 0], X, null, 'around', { gap, bend, axis: X, tries })
  // The place made is the one its ring says.
  const place = tries.find((q) => Math.hypot(...jointPivot(q, X, gap).map((v, k) => v - c.rings![span === 'end' ? 'minus' : 'plus'].at[k])) < 1e-6)!
  const [x, y, z] = jointPivot(place, X, gap)
  const plus = solid(c.plus)
  const minus = solid(c.minus)
  const swung = (deg: number) =>
    minus.intersect(plus.translate([-x, -y, -z]).rotate([turn, 0, 0]).rotate(style === 'rings' ? [0, 0, deg] : [0, deg, 0]).rotate([-turn, 0, 0]).translate([x, y, z])).volume()
  return { c, plus, minus, swung, pivot: x }
}

describe.each<FlexStyle>(['rings', 'cone', 'pin'])('%s', (style) => {
  describe.each<FlexSpan>(['start', 'middle', 'end'])('with the cut at its %s', (span) => {
    it('is two closed pieces with air between them, swings as asked, and holds', () => {
      // Rings take a second or more each, and have their sizes tried elsewhere.
      const all = [[1.2, 0.4, 40], [1.6, 0.6, 20], [2, 0.7, 10]] as const
      for (const [size, gap, bend] of style === 'rings' ? all.slice(0, 1) : all) {
        const said = `${size}, ${gap}, ${bend}°`
        const { c, plus, minus, swung } = make(style, span, { size, gap, bend })
        for (const [mesh, s] of [[c.plus, plus], [c.minus, minus]] as const) {
          expect(openEdges(mesh.indices, mesh.positions.length / 3), said).toBe(0)
          expect(s.decompose(), said).toHaveLength(1)
        }
        expect(minus.minGap(plus, 2), said).toBeGreaterThan(gap * 0.85)
        for (const k of [-1, -0.5, 0.5, 1]) expect(swung(bend * k), `${said} at ${k}`).toBeLessThan(2e-3)
        expect(swung(bend + 20), said).toBeGreaterThan(0.5)
        for (const d of [[1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
          const pulled = [1.5, 2, 3, 4].map((k) => minus.intersect(plus.translate(d.map((v) => v * k * gap) as Vec3)).volume())
          expect(Math.max(...pulled), `${said} pulled ${d}`).toBeGreaterThan(0.02 * size ** 3)
        }
      }
    })

    it('swings the way it is turned', () => {
      const { swung } = make(style, span, { turn: 35 })
      for (const k of [-20, 0, 20]) expect(swung(k), `${k}°`).toBeLessThan(2e-3)
    })

    it('leaves the cut where it was drawn, and lies in the piece it should', () => {
      const { plus, minus, pivot } = make(style, span)
      // At the sides, level with the joint, the gap lies about the cut.
      const side = (s: Manifold) => s.trimByPlane([0, 1, 0], W / 2 - 0.4).boundingBox()
      const mid = (side(minus).max[0] + side(plus).min[0]) / 2
      expect(mid).toBeCloseTo(AT, 1)
      if (span === 'start') {
        expect(pivot).toBeGreaterThan(AT + 2)
        expect(plus.boundingBox().min[0]).toBeGreaterThan(AT)
      } else if (span === 'end') {
        expect(pivot).toBeLessThan(AT - 2)
        expect(minus.boundingBox().max[0]).toBeLessThan(AT)
      } else {
        expect(plus.boundingBox().min[0]).toBeLessThan(AT - 1)
        expect(minus.boundingBox().max[0]).toBeGreaterThan(AT + 1)
      }
    })

    it('says how deep it goes: a piece as long takes it, a shorter one does not', () => {
      const p = bar()
      const face = planeFace(p.positions, p.indices, [AT, 0, 0], X)
      const { depth } = jointRoom(face, insideBar(), 0.6, null, 1.6, null, 0, style, span)!
      const at = (d: number) => ({ from: span === 'start' ? 0 : AT - d, to: span === 'end' ? 60 : AT + d })
      expect(make(style, span, at(depth + 0.3)).c.rings).not.toBeNull()
      expect(() => make(style, span, at(depth - 1.5))).toThrow()
    })
  })

  it('is made with its usual gap, as large as it fits by itself', () => {
    const gap = usualGap(style)
    for (const span of ['start', 'middle', 'end'] as const) {
      const { plus, minus, swung } = make(style, span, { size: null, gap })
      expect(minus.minGap(plus, 2), span).toBeGreaterThan(gap * 0.85)
      for (const deg of [-20, 20]) expect(swung(deg), `${span} at ${deg}°`).toBeLessThan(2e-3)
    }
  })

  it('has its usual place where none is chosen, and goes the least deep in the middle', () => {
    const p = bar()
    const face = planeFace(p.positions, p.indices, [AT, 0, 0], X)
    expect(fitJoint(face, 0.6, null, 1.6, 0, () => true, style)[0].span).toBe(usualSpan(style))
    const depth = (span: FlexSpan) => jointRoom(face, insideBar(), 0.6, null, 1.6, null, 0, style, span)!.depth
    expect(depth('middle')).toBeLessThan(depth('start'))
    expect(depth('end')).toBeCloseTo(depth('start'))
  })
})
