// SPDX-License-Identifier: AGPL-3.0-only
// A flexible joint: two rings linked like a chain's, one standing on each
// piece, so the pieces are printed together in place, never touch, and swing
// from side to side without coming apart.
//
// The measures follow from two numbers, the ring's thickness 2r and the air
// g between the rings. Each ring's tube runs through the middle of the other
// ring's hole, so the ring's radius (to the middle of its tube) is R = 2r + g
// and the two middles lie R apart, half each side of the cut. The − piece's
// ring stands upright; the + piece's lies flat, and is round about the
// upright line through its own middle — so a turn about that line leaves it
// where it was, and that line is what the joint swings about.
//
// To print without supports each ring is filled down to the bed: the upright
// one as a fin, the flat one as two legs either side of the fin, with only
// the short bridge through the fin's hole hanging. Both are kept inside the
// model's own shape. The room they need is taken out of the opposite piece:
// the flat ring's own shape, a gap larger, and the fin's, swept through the
// swing. The two cut faces lean back from each other by half the swing each.

import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import { MessageError } from '../../../src/i18n'
import type { Vec3 } from '../../../src/core/types'
import { msg } from '../words'
import { hingeDepth, hingeInside, hingeNeeds, hingeRings, hingeShape, makeHinge, type HingeStyle } from './hinge'
import { facePoint, faceRegions, insideFace, onFace, type CutFace } from './cutFace'

/** One of a joint's rings: its middle, the direction through its hole, the
 *  radius to the middle of its tube and the tube's own. */
export interface JointRing {
  at: Vec3
  axis: Vec3
  R: number
  r: number
  /** A hinge's pin or cones are no ring but a rod along `axis`, `r` thick:
   *  so far to both sides of `at`, from the first to the second. */
  rod?: [number, number]
}

/** How a joint is held together: two linked rings, or a hinge by cones or by
 *  a pin (see hinge.ts). */
export type FlexStyle = 'rings' | HingeStyle

/** Where along the joint the cut goes: at its start, the joint past it in the
 *  + piece; through its middle; or at its end, the joint before it in the −
 *  piece. The cut itself stays where it was drawn. */
export type FlexSpan = 'start' | 'middle' | 'end'

/** What a style has where none is chosen. */
export const usualSpan = (style: FlexStyle): FlexSpan => (style === 'rings' ? 'middle' : 'start')
/** The hinges' was found by printing them: at 0.3 they still came free easily,
 *  and a little more is left for other printers. */
export const usualGap = (style: FlexStyle): number => (style === 'rings' ? 0.7 : 0.4)

export interface FlexSettings {
  /** Air between the moving parts, mm. */
  gap: number
  /** How far the joint swings each way, degrees. */
  bend: number
}

/** A place for the joint's middle, the thickness of its rings, mm, and how
 *  far it is turned about the cut's direction, degrees. */
export interface FlexPlace {
  at: Vec3
  size: number
  turn: number
  /** Linked rings when left out. */
  style?: FlexStyle
  /** As is usual for the style when left out. */
  span?: FlexSpan
  /** How far the cut's face runs below and above it: a hinge's tongue is as
   *  high. */
  reach?: [number, number]
}

export interface Flex extends FlexSettings {
  /** Places to try, best first: the first whose rings fit inside the piece
   *  is made. */
  tries: FlexPlace[]
  /** The cut's direction, from its − side to its +. */
  axis: Vec3
}

const AROUND = 48
const TUBE = 24

export const ringRadius = (size: number, gap: number) => size + gap

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2])
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** Turned further than this off the upright, a joint is not filled down to the
 *  bed: its fill would hang more than it stands. */
const FILL_TURN = 45

/** The joint's own directions: `x` across the cut, `z` up — the line it swings
 *  about — and `y` the way it swings. Z is up where the cut stands on the
 *  bed; a cut that lies flat has no up of its own and takes Y, and its rings
 *  are not filled down to a bed. `turn` turns it all about the cut's
 *  direction, degrees: at 90 what swung from side to side swings up and
 *  down. */
export function jointFrame(axis: Vec3, turn = 0): { x: Vec3; y: Vec3; z: Vec3; standing: boolean } {
  const x = unit(axis)
  const stands = Math.abs(x[2]) < 0.8
  const standing = stands && Math.abs(turn) <= FILL_TURN
  const up: Vec3 = stands ? [0, 0, 1] : [0, 1, 0]
  const d = up[0] * x[0] + up[1] * x[1] + up[2] * x[2]
  const z0 = unit([up[0] - d * x[0], up[1] - d * x[1], up[2] - d * x[2]])
  const y0 = cross(z0, x)
  const c = Math.cos((turn * Math.PI) / 180)
  const s = Math.sin((turn * Math.PI) / 180)
  const z: Vec3 = [c * z0[0] + s * y0[0], c * z0[1] + s * y0[1], c * z0[2] + s * y0[2]]
  return { x, y: cross(z, x), z, standing }
}

const isHinge = (style: FlexStyle | undefined): style is HingeStyle => style === 'cone' || style === 'pin'

/** A joint the cut is at the end of is one it is at the start of, seen from the
 *  other side: the other way along the arrow, and turned the other way about
 *  it to swing as before. */
const turnedRound = (place: FlexPlace): FlexPlace => ({ ...place, span: 'start', turn: -place.turn })
const opposite = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]]

/** How far past the cut the middle of a joint of rings lies: at its start, so
 *  far that the flat ring is a gap clear of it. */
const ringsPast = (span: FlexSpan | undefined, size: number, gap: number) => (span === 'start' ? ringRadius(size, gap) / 2 + size / 2 + gap : 0)

/** A place on the line a joint swings about. */
export const jointPivot = (place: FlexPlace, axis: Vec3, gap: number): Vec3 => jointRings(place, axis, gap)[place.span === 'end' ? 'minus' : 'plus'].at

/** The two rings of a joint at a place: the − piece's, upright, and the +
 *  piece's, flat — or the other way round with the cut at the joint's end. */
export function jointRings(place: FlexPlace, axis: Vec3, gap: number): { minus: JointRing; plus: JointRing } {
  if (place.span === 'end') {
    const { minus, plus } = jointRings(turnedRound(place), opposite(axis), gap)
    return { minus: plus, plus: minus }
  }
  const frame = jointFrame(axis, place.turn)
  const { x, y, z } = frame
  if (isHinge(place.style)) return hingeRings(place.style, hingeShape(place.style, place.size, gap, place.span === 'middle'), place.at, frame, gap)
  const r = place.size / 2
  const R = ringRadius(place.size, gap)
  const along = (d: number): Vec3 => [place.at[0] + d * x[0], place.at[1] + d * x[1], place.at[2] + d * x[2]]
  const past = ringsPast(place.span, place.size, gap)
  return { minus: { at: along(past - R / 2), axis: y, R, r }, plus: { at: along(past + R / 2), axis: z, R, r } }
}

/** How thick a joint's rings are, mm: the bounds, thinnest only so there is
 *  something to make; the thinnest suggested, which none fitted by itself goes
 *  under; and the thickest one fitted by itself is, of rings and of a hinge,
 *  whose parts are thicker than what it goes by. */
export const FLEX_SIZE = { min: 0.1, max: 20, advised: 1.6, auto: 6, autoHinge: 3 } as const

/** How far from its middle a joint needs the cut's face, to both sides, and up
 *  and down. */
interface Core {
  side: number
  up: number
}

/** That of rings: to the outer half of their tubes. */
function jointCore(size: number, gap: number, style: FlexStyle, span: FlexSpan): Core {
  if (isHinge(style)) return hingeNeeds(hingeShape(style, size, gap, span === 'middle'), gap)
  const all = ringRadius(size, gap) + size / 4
  return { side: all, up: all }
}

const times = (c: Core, f: number): Core => ({ side: c.side * f, up: c.up * f })

/** The directions a joint lies along on a face, in the face's coordinates. */
function jointOnFace(face: CutFace, turn: number): { side: [number, number]; up: [number, number]; standing: boolean } {
  const { y, z, standing } = jointFrame(face.normal, turn)
  const on = (a: Vec3): [number, number] => [
    a[0] * face.u[0] + a[1] * face.u[1] + a[2] * face.u[2],
    a[0] * face.v[0] + a[1] * face.v[1] + a[2] * face.v[2],
  ]
  return { side: on(y), up: on(z), standing }
}

type OnFace = ReturnType<typeof jointOnFace>
type Spot = { x: number; y: number }

/** Where a joint may go at a place of the face, best first: there, or — free to
 *  move up and down, `span` the face's reach each way — low down on a cut that
 *  stands on the bed, or further up where a slope leaves its sides no room so
 *  low; else in the middle. A hinge goes in the middle, where its cut faces
 *  open the least, or a little off it. */
function spotsAt({ up, standing }: OnFace, from: Spot, span: [number, number] | null, core: Core, lip: number, style: FlexStyle): Spot[] {
  const middle = span ? (span[0] + span[1]) / 2 : 0
  const low = span ? span[0] + core.up + lip : 0
  const lifts = !span ? [0] : isHinge(style) ? [0, -0.15, 0.15, -0.3, 0.3].map((k) => middle + k * (span[1] - span[0])) : !standing ? [middle] : low < middle ? [0, 1 / 3, 2 / 3, 1].map((k) => low + k * (middle - low)) : [low]
  return lifts.map((lift) => ({ x: from.x + lift * up[0], y: from.y + lift * up[1] }))
}

/** The ends of what a joint needs of the face: right, left, above, below. */
const cornersOf = ({ side, up }: OnFace, at: Spot, core: Core): Spot[] =>
  [[core.side, 0], [-core.side, 0], [0, core.up], [0, -core.up]].map(([a, b]) => ({ x: at.x + a * side[0] + b * up[0], y: at.y + a * side[1] + b * up[1] }))

const takes = (face: CutFace, on: OnFace, at: Spot, core: Core) =>
  insideFace(face, at.x, at.y) && cornersOf(on, at, core).every((c) => insideFace(face, c.x, c.y))

/** Where a joint goes on a face and how thick, thickest first: low down where
 *  the cut stands on the bed, as large as leaves a wall round the room it
 *  needs — or, on a face too narrow for that, as large as its rings
 *  themselves have room for. `at` and `size` hold what was chosen by hand;
 *  `holds` says whether the piece holds a joint's rings past the cut. */
export function fitJoint(face: CutFace, gap: number, at: { x: number; y: number } | null, size: number | null, turn = 0, holds: (p: FlexPlace) => boolean = () => true, style: FlexStyle = 'rings', span: FlexSpan = usualSpan(style)): FlexPlace[] {
  const on = jointOnFace(face, turn)
  const { side, up } = on
  const sizes: number[] = []
  if (size !== null) sizes.push(size)
  else for (let s = isHinge(style) ? FLEX_SIZE.autoHinge : FLEX_SIZE.auto; s >= FLEX_SIZE.advised - 1e-9; s -= 0.2) sizes.push(Math.round(s * 10) / 10)

  const roomy: FlexPlace[] = []
  const tight: FlexPlace[] = []
  for (const from of at ? [at] : faceRegions(face)) {
    const runs = at ? null : reach(face, from.x, from.y, up)
    if (!at && !runs) continue
    for (const s of sizes) {
      const r = s / 2
      const R = ringRadius(s, gap)
      const core = jointCore(s, gap, style, span)
      const placed = (c: Spot): FlexPlace => ({ at: facePoint(face, c.x, c.y), size: s, turn, span, ...(isHinge(style) ? { style, reach: tongueReach(face, c, on, hingeShape(style, s, gap).tongue) } : {}) })
      const c = spotsAt(on, from, runs, core, 0.02, style).find((q) => takes(face, on, q, core) && holds(placed(q)))
      if (!c) continue
      const inside = (a: number, b: number) => insideFace(face, c.x + a * side[0] + b * up[0], c.y + a * side[1] + b * up[1])
      const wide = isHinge(style) ? core.side + 0.4 : R + r + gap + 0.8
      const high = isHinge(style) ? core.up + 0.8 : R + r + 0.8
      const p = placed(c)
      if (inside(wide, 0) && inside(-wide, 0) && inside(0, high) && (!isHinge(style) || inside(0, -high))) roomy.push(p)
      else tight.push(p)
    }
    if (roomy.length + tight.length > 0) break
  }
  // A thin ring with walls is worth less than a sturdy one without.
  const sturdy = roomy.filter((p) => p.size >= 2.4)
  const all = [...sturdy, ...tight, ...roomy.filter((p) => p.size < 2.4)]
  // A few, from the first to the last: each is tried against the solid.
  const few = Math.min(6, all.length)
  return Array.from({ length: few }, (_, i) => all[few === 1 ? 0 : Math.round((i * (all.length - 1)) / (few - 1))])
}

/** Whether a place is inside the piece. */
export type Inside = (x: number, y: number, z: number) => boolean

const ROUND_RING = 24
const ROUND_TUBE = 8
/** The heart of a tube, as holdsRing has it, and what a surface could cut off
 *  it unseen between two of the places tried round it. */
const HEART = 0.5 / Math.cos(Math.PI / ROUND_TUBE)

/** Whether both rings of a joint run inside the piece all the way round, by
 *  the heart of their tubes, as the cut will ask (holdsRing). */
export function ringsInside(inside: Inside, place: FlexPlace, axis: Vec3, gap: number): boolean {
  if (place.span === 'end') return ringsInside(inside, turnedRound(place), opposite(axis), gap)
  if (isHinge(place.style)) return hingeInside(inside, hingeShape(place.style, place.size, gap, place.span === 'middle'), place.at, jointFrame(axis, place.turn), gap)
  const { minus, plus } = jointRings(place, axis, gap)
  return [minus, plus].every(({ at, axis: z, R, r }) => {
    const b = basisOf(z)
    for (let i = 0; i < ROUND_RING; i++) {
      // Far apart one after another: a ring that stands out is soon found.
      const a = (2 * Math.PI * ((i * 7) % ROUND_RING)) / ROUND_RING
      const out = [0, 1, 2].map((k) => Math.cos(a) * b.x[k] + Math.sin(a) * b.y[k])
      for (let j = 0; j < ROUND_TUBE; j++) {
        const c = (2 * Math.PI * j) / ROUND_TUBE
        const d = R + HEART * r * Math.cos(c)
        const h = HEART * r * Math.sin(c)
        if (!inside(at[0] + d * out[0] + h * z[0], at[1] + d * out[1] + h * z[1], at[2] + d * out[2] + h * z[2])) return false
      }
    }
    return true
  })
}

/** What a joint needs of the cut's face, and whether the face has it. */
export interface JointRoom {
  /** Where it is, or would be, and how thick its rings are. */
  place: FlexPlace
  fits: boolean
  /** The face has the room, whether or not the piece behind it does. */
  onFace: boolean
  /** Turned so far that it is not filled down to the bed, as it would be
   *  upright. */
  unfilled: boolean
  /** How far across the face has to be at its middle, and how far up. */
  across: number
  high: number
  /** How far it reaches into the piece: each side of the cut, with that
   *  through its middle, or into the one side the joint lies on. */
  depth: number
  /** The ends of that room on the face: right, left, above, below; and
   *  whether the face reaches so far. */
  corners: { at: Vec3; ok: boolean }[]
  /** While it does not fit: how far across a room the face has at best, 0 for
   *  none, and how many times as large the piece would take it, or null. */
  has: number
  grow: number | null
}

/** The most a piece is told to be made larger to take a joint. */
const GROW_MOST = 20

/** The room for the joint in hand: `fit` where it goes, when it fits. Where it
 *  does not, it is shown where the piece comes nearest to having room, as
 *  thick as was asked for or as thin as it is made. */
export function jointRoom(face: CutFace, inside: Inside, gap: number, at: Spot | null, size: number | null, fit: FlexPlace | null, turn = 0, style: FlexStyle = 'rings', span: FlexSpan = usualSpan(style)): JointRoom | null {
  const on = jointOnFace(face, turn)
  const s = fit?.size ?? size ?? FLEX_SIZE.advised
  const core = jointCore(s, gap, style, span)
  const R = ringRadius(s, gap)
  const room = (middle: Spot, grow: number | null): JointRoom => ({
    place: fit ?? { at: facePoint(face, middle.x, middle.y), size: s, turn, style, span },
    fits: fit !== null,
    onFace: takes(face, on, middle, core),
    unfilled: !on.standing && jointFrame(face.normal).standing,
    across: 2 * core.side,
    high: 2 * core.up,
    depth: isHinge(style) ? hingeDepth(hingeShape(style, s, gap, span === 'middle'), gap) : 1.5 * R + s / 2 + ringsPast(span === 'middle' ? span : 'start', s, gap),
    corners: cornersOf(on, middle, core).map((c) => ({ at: facePoint(face, c.x, c.y), ok: insideFace(face, c.x, c.y) })),
    has: fit ? 2 * core.side : grow ? (2 * core.side) / grow : 0,
    grow: fit ? null : grow,
  })
  if (fit) {
    const [x, y] = onFace(face, fit.at)
    return room({ x, y }, null)
  }
  const spots = (at ? [at] : faceRegions(face)).map((from) => ({ from, runs: at ? null : reach(face, from.x, from.y, on.up) })).filter((p) => at || p.runs)
  if (spots.length === 0) return null
  // A piece f times as large has room for the joint where this one has room
  // for one 1/f as large — and a hundredth to spare.
  for (let f = 1; f <= GROW_MOST; f *= 1.01) {
    for (const { from, runs } of spots) {
      const small = times(core, 1.01 / f)
      const c = spotsAt(on, from, runs, small, 0.02 / f, style).find(
        (q) => takes(face, on, q, small) && ringsInside(inside, { at: facePoint(face, q.x, q.y), size: (s * 1.01) / f, turn, style, span }, face.normal, (gap * 1.01) / f),
      )
      if (!c) continue
      // Where the face has the room and only the depth is short, it is shown
      // where it would go, not where a smaller one would.
      return room(spotsAt(on, from, runs, core, 0.02, style).find((q) => takes(face, on, q, core)) ?? c, f)
    }
  }
  const { from, runs } = spots[0]
  return room(runs ? { x: from.x + ((runs[0] + runs[1]) / 2) * on.up[0], y: from.y + ((runs[0] + runs[1]) / 2) * on.up[1] } : from, null)
}

/** How far the face runs down and up from a place in it, along `up`. */
function reach(face: CutFace, x: number, y: number, up: [number, number]): [number, number] | null {
  let low = -Infinity
  let high = Infinity
  for (const loop of face.loops) {
    const m = loop.length / 2
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const ax = loop[j * 2] - x, ay = loop[j * 2 + 1] - y, bx = loop[i * 2] - x, by = loop[i * 2 + 1] - y
      const sa = ax * up[1] - ay * up[0]
      const sb = bx * up[1] - by * up[0]
      if (sa > 0 === sb > 0) continue
      const t = sa / (sa - sb)
      const d = (ax + t * (bx - ax)) * up[0] + (ay + t * (by - ay)) * up[1]
      if (d <= 0) low = Math.max(low, d)
      else high = Math.min(high, d)
    }
  }
  return Number.isFinite(low) && Number.isFinite(high) ? [low, high] : null
}

/** How far the face runs below and above a place, over a tongue's thickness. */
function tongueReach(face: CutFace, at: Spot, { side, up }: OnFace, tongue: number): [number, number] {
  let below = 0
  let above = 0
  for (const k of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const x = at.x + k * tongue * side[0]
    const y = at.y + k * tongue * side[1]
    const span = insideFace(face, x, y) ? reach(face, x, y, up) : null
    if (!span) continue
    below = Math.max(below, -span[0])
    above = Math.max(above, span[1])
  }
  return [below, above]
}

/** A ring as a solid, its tube `r` thick. */
function ringSolid(wasm: ManifoldToplevel, ring: JointRing, r: number, made: Manifold[]): Manifold {
  const { x, y, z } = basisOf(ring.axis)
  const flat = ring.rod ? rods(wasm, ring.rod, r, made) : torus(wasm, ring.R, r, made)
  const placed = flat.transform([...x, 0, ...y, 0, ...z, 0, ...ring.at, 1])
  made.push(placed)
  return placed
}

function basisOf(z: Vec3): { x: Vec3; y: Vec3; z: Vec3 } {
  const x = unit(cross(Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], z))
  return { x, y: cross(z, x), z }
}

/** A ring round Z at the origin. */
function torus(wasm: ManifoldToplevel, R: number, r: number, made: Manifold[]): Manifold {
  const disc = wasm.CrossSection.circle(r, TUBE)
  const out = disc.translate([R, 0])
  const solid = out.revolve(AROUND)
  disc.delete()
  out.delete()
  made.push(solid)
  return solid
}

/** A rod to both sides along Z, about the origin. */
function rods(wasm: ManifoldToplevel, [from, to]: [number, number], r: number, made: Manifold[]): Manifold {
  if (from === 0) {
    const all = wasm.Manifold.cylinder(2 * to, r, r, TUBE, true)
    made.push(all)
    return all
  }
  const one = wasm.Manifold.cylinder(to - from, r, r, TUBE)
  const ends = [from, -to].map((z) => one.translate([0, 0, z]))
  const both = wasm.Manifold.union(ends)
  made.push(one, ...ends, both)
  return both
}

/** Whether a ring runs unbroken through a solid: the heart of its tube, half
 *  as thick, lies in it all the way round. */
export function holdsRing(wasm: ManifoldToplevel, solid: Manifold, ring: JointRing, made: Manifold[]): boolean {
  const heart = ringSolid(wasm, ring, ring.r / 2, made)
  const shared = solid.intersect(heart)
  made.push(shared)
  return shared.volume() > 0.995 * heart.volume()
}

/** Put a flexible joint between the two sides of a cut. `whole` is the piece
 *  before it; `extent` how far the cut's face runs from the place given,
 *  so the lean of the cut faces is taken there and nowhere else. */
export function flexJoint(
  wasm: ManifoldToplevel,
  whole: Manifold,
  plus: Manifold,
  minus: Manifold,
  flex: Flex,
  facePoints: ArrayLike<number>,
  made: Manifold[],
): { plus: Manifold; minus: Manifold; rings: { plus: JointRing; minus: JointRing } } {
  if (flex.tries[0]?.span === 'end') {
    const done = flexJoint(wasm, whole, minus, plus, { ...flex, axis: opposite(flex.axis), tries: flex.tries.map(turnedRound) }, facePoints, made)
    return { plus: done.minus, minus: done.plus, rings: { plus: done.rings.minus, minus: done.rings.plus } }
  }
  const keep = (m: Manifold) => {
    made.push(m)
    return m
  }
  const g = flex.gap
  const held = (p: FlexPlace) => {
    const rings = jointRings(p, flex.axis, g)
    return holdsRing(wasm, whole, rings.minus, made) && holdsRing(wasm, whole, rings.plus, made)
  }
  /** Both sides done, if what holds them together came out whole. */
  const joined = (rings: ReturnType<typeof jointRings>, plusDone: Manifold, minusDone: Manifold) => {
    if (!holdsRing(wasm, minusDone, rings.minus, made) || !holdsRing(wasm, plusDone, rings.plus, made)) {
      throw new MessageError(msg('assemble.flex.error.noRoom'))
    }
    return { plus: plusDone, minus: minusDone, rings }
  }
  const box = whole.boundingBox()
  const size = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2])
  if (isHinge(flex.tries[0]?.style)) {
    // Its slot can cut off what a smaller one leaves on.
    let why: unknown = null
    for (const p of flex.tries) {
      if (!isHinge(p.style) || !held(p)) continue
      try {
        const f = jointFrame(flex.axis, p.turn)
        const done = makeHinge(wasm, whole, plus, minus, p.style, p, f, g, flex.bend, facePoints, keep)
        return joined(jointRings(p, flex.axis, g), withoutScraps(wasm, plus, done.plus, made), withoutScraps(wasm, minus, done.minus, made))
      } catch (error) {
        if (!(error instanceof MessageError)) throw error
        why ??= error
      }
    }
    throw why ?? new MessageError(msg('assemble.flex.error.noRoom'))
  }
  const place = flex.tries.find(held)
  if (!place) throw new MessageError(msg('assemble.flex.error.noRoom'))
  const rings = jointRings(place, flex.axis, g)
  const frame = jointFrame(flex.axis, place.turn)
  const { x, y, z } = frame
  const r = place.size / 2
  const R = rings.plus.R
  // The joint's middle, and how far past the cut it lies.
  const past = ringsPast(place.span, place.size, g)
  const middle: Vec3 = [place.at[0] + past * x[0], place.at[1] + past * x[1], place.at[2] + past * x[2]]
  const toWorld = (m: Manifold) => keep(m.transform([...x, 0, ...y, 0, ...z, 0, ...middle, 1]))

  // How far the piece reaches below the joint, and the face to every side.
  const down = size + 1
  let sideReach = 0
  let upReach = 0
  let bow = 0
  for (let i = 0; i < facePoints.length; i += 3) {
    const d: Vec3 = [facePoints[i] - place.at[0], facePoints[i + 1] - place.at[1], facePoints[i + 2] - place.at[2]]
    bow = Math.max(bow, Math.abs(d[0] * x[0] + d[1] * x[1] + d[2] * x[2]))
    sideReach = Math.max(sideReach, Math.abs(d[0] * y[0] + d[1] * y[1] + d[2] * y[2]))
    upReach = Math.max(upReach, Math.abs(d[0] * z[0] + d[1] * z[1] + d[2] * z[2]))
  }

  // Everything below is made about the joint's middle: x across the cut, z up.
  /** The upright ring with its fin, grown by `by`. */
  const fin = (by: number) => {
    const ring = keep(keep(torus(wasm, R, r + by, made).rotate([90, 0, 0])).translate([-R / 2, 0, 0]))
    if (!frame.standing) return ring
    // Its nose, in the flat ring's hole, is round about the line the joint
    // swings about, as the hole is: square, its corners would bite into the
    // flat ring, and through a thin one. Grown upward too: the shoulders of
    // the fin are square.
    const back = 2 * R + r + by + past
    const straight = keep(keep(wasm.Manifold.cube([back, 2 * (r + by), down + by])).translate([R / 2 - back, -(r + by), -down]))
    const nose = keep(keep(wasm.Manifold.cylinder(down + by, r + by, r + by, AROUND)).translate([R / 2, 0, -down]))
    const slab = keep(straight.add(nose))
    const bore = keep(keep(keep(wasm.Manifold.cylinder(4 * r + 4 * g, R - by, R - by, AROUND, true)).rotate([90, 0, 0])).translate([-R / 2, 0, 0]))
    return keep(ring.add(keep(slab.subtract(bore))))
  }
  /** The flat ring with its legs, grown by `by`. */
  const legs = (by: number) => {
    const ring = keep(torus(wasm, R, r + by, made).translate([R / 2, 0, 0]))
    if (!frame.standing) return ring
    const outer = keep(wasm.Manifold.cylinder(down + by, R + r + by, R + r + by, AROUND))
    const inner = keep(keep(wasm.Manifold.cylinder(down + 2, R - r - by, R - r - by, AROUND)).translate([0, 0, -1]))
    return keep(ring.add(keep(keep(outer.subtract(inner)).translate([R / 2, 0, -down]))))
  }
  /** What a cut face leans back by: the side of the cut from `gap / 2` before
   *  it on, falling away to both sides by half the swing. */
  const lean = (sign: 1 | -1) => {
    const t = Math.tan((flex.bend * Math.PI) / 360)
    const s = sideReach + 0.5
    const far = bow + 0.5
    const h = upReach + 0.5
    const pts: [number, number][] = [
      [-g / 2, 0],
      [-g / 2 - s * t, -s],
      [far, -s],
      [far, s],
      [-g / 2 - s * t, s],
    ]
    const section = new wasm.CrossSection([sign > 0 ? pts : pts.map(([a, b]): [number, number] => [-a, b]).reverse()])
    const solid = keep(section.extrude(2 * h))
    section.delete()
    return toWorld(keep(solid.translate([-past, 0, -h])))
  }

  // The fin's room: swept through the swing about the flat ring's middle, in
  // steps small enough that the gap takes up what lies between them.
  const fat = fin(g * 0.98)
  const steps = Math.max(1, Math.ceil(flex.bend / 3))
  const swept: Manifold[] = []
  const centred = keep(fat.translate([-R / 2, 0, 0]))
  for (let k = -steps; k <= steps; k++) swept.push(keep(keep(centred.rotate([0, 0, (flex.bend * k) / steps])).translate([R / 2, 0, 0])))
  const finRoom = toWorld(keep(wasm.Manifold.union(swept)))
  const legRoom = toWorld(legs(g))

  const ownFin = keep(toWorld(fin(0)).intersect(whole))
  // The fin's room, square where the air round the fin is round, would bite
  // into a flat ring thin beside the gap. The ring itself runs a gap clear of
  // the fin all the way and through the whole swing, so it is left whole.
  const flatRing = keep(ringSolid(wasm, rings.plus, r, made).intersect(whole))
  const ownLegs = keep(keep(keep(toWorld(legs(0)).intersect(whole)).subtract(finRoom)).add(flatRing))
  const minusLeft = keep(keep(minus.subtract(lean(1))).subtract(legRoom))
  const plusLeft = keep(keep(plus.subtract(lean(-1))).subtract(finRoom))
  const minusDone = withoutScraps(wasm, minus, keep(minusLeft.add(ownFin)), made)
  const plusDone = withoutScraps(wasm, plus, keep(plusLeft.add(ownLegs)), made)
  return joined(rings, plusDone, minusDone)
}

/** A piece with the crumbs its joint cut loose taken out. More than a crumb
 *  — an ear, the end of a tail — is no crumb: the joint does not fit there. */
function withoutScraps(wasm: ManifoldToplevel, before: Manifold, after: Manifold, made: Manifold[]): Manifold {
  const had = before.decompose()
  const has = after.decompose()
  made.push(...had, ...has)
  if (has.length <= had.length) return after
  const bySize = [...has].sort((a, b) => b.volume() - a.volume())
  const crumbs = bySize.slice(had.length)
  if (crumbs.some((c) => c.volume() > 0.01 * after.volume())) throw new MessageError(msg('assemble.flex.error.loose'))
  const whole = wasm.Manifold.compose(bySize.slice(0, had.length))
  made.push(whole)
  return whole
}
