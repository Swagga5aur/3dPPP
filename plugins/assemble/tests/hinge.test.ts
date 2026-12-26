// SPDX-License-Identifier: AGPL-3.0-only
// The two hinges on a bar lying on the bed: closed pieces that never touch,
// at rest or swung as far as asked; held, so neither pulls off the other; and
// kept whole by the cuts after them.
import { beforeAll, describe, expect, it } from 'vitest'
import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d'
import type { Vec3 } from '../../../src/core/types'
import { planeFace } from '../core/cutFace'
import { cutByPlane, type CutResult } from '../core/cutSolid'
import { fitJoint, jointRoom, ringsInside, type Inside } from '../core/flexJoint'
import type { HingeStyle } from '../core/hinge'
import { openEdges, type PieceMesh } from '../core/pieceMesh'
import { scaledPiece } from '../core/scalePieces'

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await Module()
  wasm.setup()
})

const STYLES: HingeStyle[] = ['cone', 'pin']
const read = (s: Manifold): PieceMesh => {
  const m = s.getMesh()
  return { positions: Float32Array.from(m.vertProperties), indices: Uint32Array.from(m.triVerts), labels: new Uint8Array(m.triVerts.length / 3).fill(1) }
}
/** A bar along X from 0, `w` wide, standing on z 0. */
const bar = (l: number, w: number, h: number) => read(wasm.Manifold.cube([l, w, h]).translate([0, -w / 2, 0]))
const insideBar = (l: number, w: number, h: number): Inside => (x, y, z) => x > 0 && x < l && Math.abs(y) < w / 2 && z > 0 && z < h
const solid = (p: PieceMesh) => {
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: p.positions, triVerts: p.indices })
  mesh.merge()
  return new wasm.Manifold(mesh)
}
interface Opts { gap?: number; bend?: number; size?: number | null; turn?: number; held?: Parameters<typeof cutByPlane>[7]; axis?: Vec3 }
const cut = (style: HingeStyle, p: PieceMesh, at: Vec3, inside: Inside, { gap = 0.7, bend = 20, size = null, turn = 0, held = [], axis = [1, 0, 0] }: Opts = {}): CutResult => {
  const face = planeFace(p.positions, p.indices, at, axis)
  const tries = fitJoint(face, gap, null, size, turn, (q) => ringsInside(inside, q, axis, gap), style)
  return cutByPlane(wasm, p, at, axis, null, 'around', { gap, bend, axis, tries }, held)
}
const usual = (style: HingeStyle, o?: Opts) => cut(style, bar(60, 16, 13), [30, 0, 0], insideBar(60, 16, 13), o)
/** How much of the + piece lies in the − one, the + moved first. */
const clash = (c: CutResult, move: (m: Manifold) => Manifold) => solid(c.minus).intersect(move(solid(c.plus))).volume()
/** Swung about the line through the hinge, which lies along Y when `turn` is 0. */
const swing = (c: CutResult, deg: number, turn = 0) => (m: Manifold) => {
  const [x, y, z] = c.rings!.plus.at
  return m.translate([-x, -y, -z]).rotate([turn, 0, 0]).rotate([0, deg, 0]).rotate([-turn, 0, 0]).translate([x, y, z])
}
const sound = (c: CutResult) => {
  for (const p of [c.plus, c.minus]) {
    expect(openEdges(p.indices, p.positions.length / 3)).toBe(0)
    expect(solid(p).decompose()).toHaveLength(1)
  }
}
const PULLS: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [1, 0, 1], [1, 0, -1]]
const caught = (c: CutResult, d: Vec3, steps = [1.5, 2.5, 4]) => Math.max(...steps.map((s) => clash(c, (m) => m.translate([d[0] * s, d[1] * s, d[2] * s]))))

describe.each(STYLES)('a %s hinge', (style) => {
  it('makes two closed pieces in the model, with the gap between them all round', () => {
    const c = usual(style)
    sound(c)
    expect(solid(c.minus).minGap(solid(c.plus), 2)).toBeGreaterThan(0.65)
    const whole = solid(bar(60, 16, 13))
    for (const p of [c.plus, c.minus]) {
      expect(solid(p).subtract(whole).volume()).toBeLessThan(1e-3)
      expect(p.labels!.every((l) => l === 1)).toBe(true)
    }
    // The tongue stands on the bed: just above it, it reaches past the cut.
    expect(solid(c.minus).trimByPlane([0, 0, -1], -0.2).boundingBox().max[0]).toBeGreaterThan(31)
  })

  it('swings as far as asked without touching, and not much further', () => {
    for (const bend of [5, 20, 40]) {
      const c = usual(style, { bend })
      for (const k of [-1, -0.5, 0.5, 1]) expect(clash(c, swing(c, bend * k)), `${bend * k}°`).toBeLessThan(1e-3)
      for (const k of [-1, 1]) expect(clash(c, swing(c, (bend + 20) * k)), `${bend} and 20 more`).toBeGreaterThan(1)
    }
  })

  it('holds: pulled any way, it is caught', () => {
    const c = usual(style)
    for (const d of PULLS) expect(caught(c, d), `${d}`).toBeGreaterThan(0.3)
  })

  it('is made in other sizes and gaps, and still holds', () => {
    for (const [size, gap] of [[0.8, 0.3], [1.1, 0.7], [1.6, 0.4], [1.6, 1], [2, 0.5]] as const) {
      const c = usual(style, { size, gap })
      sound(c)
      for (const k of [-20, 0, 20]) expect(clash(c, swing(c, k)), `${size}, ${gap}, ${k}°`).toBeLessThan(1e-3)
      expect(solid(c.minus).minGap(solid(c.plus), 2), `${size}, ${gap}`).toBeGreaterThan(gap * 0.93)
      expect(caught(c, [1, 0, 0], [1.2, 1.6, 2, 2.5].map((k) => k * gap + 0.3 * size)), `${size}, ${gap} pulled`).toBeGreaterThan(0.02 * size ** 3)
    }
  })

  it('swings the way it is turned, and no other', () => {
    for (const turn of [-30, 45, 90]) {
      const c = cut(style, bar(60, 20, 20), [30, 0, 0], insideBar(60, 20, 20), { turn })
      sound(c)
      for (const k of [-20, 0, 20]) expect(clash(c, swing(c, k, turn)), `${turn} at ${k}°`).toBeLessThan(2e-3)
      expect(clash(c, swing(c, 20, turn + 90)), `${turn} across`).toBeGreaterThan(1)
    }
  })

  it('goes across a cut that lies flat, and a tall one', () => {
    const post = read(wasm.Manifold.cylinder(60, 9, 9, 64))
    const flat = cut(style, post, [0, 0, 30], (x, y, z) => Math.hypot(x, y) < 9 && z > 0 && z < 60, { axis: [0, 0, 1] })
    sound(flat)
    expect(clash(flat, (m) => m)).toBe(0)
    const tall = cut(style, bar(60, 14, 45), [30, 0, 0], insideBar(60, 14, 45), { bend: 30 })
    sound(tall)
    for (const k of [-30, 30]) expect(clash(tall, swing(tall, k))).toBeLessThan(1e-3)
  })

  it('leaves the piece whole past its own reach, where that is higher than the cut', () => {
    // A low arm on a high body: the slot goes no higher than it has to.
    const p = read(wasm.Manifold.cube([30, 14, 12]).translate([0, -7, 0]).add(wasm.Manifold.cube([30, 14, 60]).translate([29.9, -7, 0])))
    const inside: Inside = (x, y, z) => x > 0 && x < 59.9 && Math.abs(y) < 7 && z > 0 && z < (x > 29.9 ? 60 : 12)
    const c = cut(style, p, [29, 0, 0], inside)
    sound(c)
    for (const k of [-20, 0, 20]) expect(clash(c, swing(c, k)), `${k}°`).toBeLessThan(1e-3)
    const top = solid(p).trimByPlane([0, 0, 1], 45)
    expect(top.subtract(solid(c.plus)).volume()).toBeLessThan(1e-3)
  })

  it('is kept whole by the cuts after it, and not cut through', () => {
    const w = 16, h = 13
    const first = cut(style, bar(90, w, h), [30, 0, 0], insideBar(90, w, h))
    for (const [piece, x, keeps] of [[first.plus, 60, first.rings!.plus], [first.minus, 12, first.rings!.minus]] as const) {
      const next = cut(style, piece, [x, 0, 0], insideBar(90, w, h), { held: [keeps] })
      sound(next)
      expect(next.held).toEqual([x === 60 ? 'minus' : 'plus'])
      expect(() => cutByPlane(wasm, piece, [keeps.at[0], 0, 0], [1, 0, 0], null, 'around', null, [keeps])).toThrow(/joint/)
    }
    const big = scaledPiece({ mesh: first.plus, rings: [first.rings!.plus] }, 2, [0, 0, 0])
    expect(big.rings[0].rod![1]).toBeCloseTo(2 * first.rings!.plus.rod![1])
  })

  it('says what room it needs, and how much larger the piece would have to be', () => {
    for (const [w, h] of [[4, 20], [20, 3], [4, 3]] as const) {
      const p = bar(60, w, h)
      const faceOf = (q: PieceMesh, x: number) => planeFace(q.positions, q.indices, [x, 0, 0], [1, 0, 0])
      expect(fitJoint(faceOf(p, 30), 0.7, null, null, 0, () => true, style)).toHaveLength(0)
      expect(() => cut(style, p, [30, 0, 0], insideBar(60, w, h))).toThrow(/room/i)
      const room = jointRoom(faceOf(p, 30), insideBar(60, w, h), 0.7, null, null, null, 0, style)!
      expect(room.fits).toBe(false)
      expect(room.corners.some((c) => !c.ok)).toBe(true)
      const f = room.grow! * 1.01
      const c = cut(style, scaledPiece({ mesh: p, rings: [] }, f, [0, 0, 0]).mesh, [30 * f, 0, 0], insideBar(60 * f, w * f, h * f))
      sound(c)
      expect(clash(c, swing(c, 20))).toBeLessThan(1e-3)
    }
  })
})

it.each(STYLES)('a %s hinge takes nothing of what lies past the cut', (style) => {
  // Two long legs close either side of the cut, joined only at the hip.
  const leg = (y: number) => wasm.Manifold.cube([4, 6, 70]).translate([y, -3, -70])
  const p = read(wasm.Manifold.union([wasm.Manifold.cube([40, 24, 24]).translate([-20, -12, -0.1]), leg(1.5), leg(-5.5)]))
  const inside: Inside = (x, y, z) => Math.abs(x) < 20 && Math.abs(y) < 12 && z > -0.1 && z < 23.9
  const c = cut(style, p, [0, 0, 0], inside)
  sound(c)
  const below = (q: PieceMesh) => solid(q).trimByPlane([0, 0, -1], 15).volume()
  expect(below(c.plus) + below(c.minus)).toBeCloseTo(below(p), 1)
})

it('a cone hinge needs less height than a pin hinge, and no more width', () => {
  const p = bar(60, 16, 13)
  const face = planeFace(p.positions, p.indices, [30, 0, 0], [1, 0, 0])
  const [cone, pin] = STYLES.map((s) => jointRoom(face, insideBar(60, 16, 13), 0.4, null, 1.6, null, 0, s)!)
  expect(cone.across).toBeCloseTo(5.6)
  expect(cone.high).toBeCloseTo(4.01, 1)
  expect(cone.high).toBeLessThan(pin.high)
  expect(cone.across).toBeLessThanOrEqual(pin.across)
})
