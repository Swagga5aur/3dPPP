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
import { faceRegions, insideFace, type CutFace } from './cutFace'

/** One of a joint's rings: its middle, the direction through its hole, the
 *  radius to the middle of its tube and the tube's own. */
export interface JointRing {
  at: Vec3
  axis: Vec3
  R: number
  r: number
}

export interface FlexSettings {
  /** Air between the moving parts, mm. */
  gap: number
  /** How far the joint swings each way, degrees. */
  bend: number
}

/** A place for the joint's middle and the thickness of its rings, mm. */
export interface FlexPlace {
  at: Vec3
  size: number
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

/** The joint's own directions: `x` across the cut, `z` up. Z is up where the
 *  cut stands on the bed; a cut that lies flat has no up of its own and
 *  takes Y, and its rings are not filled down to a bed. */
export function jointFrame(axis: Vec3): { x: Vec3; y: Vec3; z: Vec3; standing: boolean } {
  const x = unit(axis)
  const standing = Math.abs(x[2]) < 0.8
  const up: Vec3 = standing ? [0, 0, 1] : [0, 1, 0]
  const d = up[0] * x[0] + up[1] * x[1] + up[2] * x[2]
  const z = unit([up[0] - d * x[0], up[1] - d * x[1], up[2] - d * x[2]])
  return { x, y: cross(z, x), z, standing }
}

/** The two rings of a joint at a place: the − piece's, upright, and the +
 *  piece's, flat. */
export function jointRings(place: FlexPlace, axis: Vec3, gap: number): { minus: JointRing; plus: JointRing } {
  const { x, y, z } = jointFrame(axis)
  const r = place.size / 2
  const R = ringRadius(place.size, gap)
  const along = (d: number): Vec3 => [place.at[0] + d * x[0], place.at[1] + d * x[1], place.at[2] + d * x[2]]
  return { minus: { at: along(-R / 2), axis: y, R, r }, plus: { at: along(R / 2), axis: z, R, r } }
}

export const FLEX_SIZE = { min: 1.6, max: 20, auto: 6 } as const

/** Where a joint goes on a face and how thick, thickest first: low down where
 *  the cut stands on the bed, as large as leaves a wall round the room it
 *  needs — or, on a face too narrow for that, as large as its rings
 *  themselves have room for. `at` and `size` hold what was chosen by hand. */
export function fitJoint(face: CutFace, gap: number, at: { x: number; y: number } | null, size: number | null): FlexPlace[] {
  const { y: side3, z: up3, standing } = jointFrame(face.normal)
  const on = (a: Vec3): [number, number] => [
    a[0] * face.u[0] + a[1] * face.u[1] + a[2] * face.u[2],
    a[0] * face.v[0] + a[1] * face.v[1] + a[2] * face.v[2],
  ]
  const side = on(side3)
  const up = on(up3)
  const place = (x: number, y: number, s: number): FlexPlace => ({
    at: [0, 1, 2].map((k) => face.origin[k] + x * face.u[k] + y * face.v[k]) as Vec3,
    size: s,
  })
  const sizes: number[] = []
  if (size !== null) sizes.push(size)
  else for (let s = FLEX_SIZE.auto; s >= FLEX_SIZE.min - 1e-9; s -= 0.2) sizes.push(Math.round(s * 10) / 10)

  const roomy: FlexPlace[] = []
  const tight: FlexPlace[] = []
  for (const from of at ? [at] : faceRegions(face)) {
    const span = at ? null : reach(face, from.x, from.y, up)
    if (!at && !span) continue
    for (const s of sizes) {
      const r = s / 2
      const R = ringRadius(s, gap)
      const core = R + r / 2
      let lift = 0
      if (span) lift = standing ? span[0] + core + 0.02 : (span[0] + span[1]) / 2
      const cx = from.x + lift * up[0]
      const cy = from.y + lift * up[1]
      const inside = (a: number, b: number) => insideFace(face, cx + a * side[0] + b * up[0], cy + a * side[1] + b * up[1])
      if (!inside(0, 0) || !inside(core, 0) || !inside(-core, 0) || !inside(0, core) || !inside(0, -core)) continue
      const wide = R + r + gap + 0.8
      const p = place(cx, cy, s)
      if (inside(wide, 0) && inside(-wide, 0) && inside(0, R + r + 0.8)) roomy.push(p)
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

/** A ring as a solid, its tube `r` thick. */
function ringSolid(wasm: ManifoldToplevel, ring: JointRing, r: number, made: Manifold[]): Manifold {
  const { x, y, z } = basisOf(ring.axis)
  const flat = torus(wasm, ring.R, r, made)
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
  const keep = (m: Manifold) => {
    made.push(m)
    return m
  }
  const g = flex.gap
  const place = flex.tries.find((p) => {
    const rings = jointRings(p, flex.axis, g)
    return holdsRing(wasm, whole, rings.minus, made) && holdsRing(wasm, whole, rings.plus, made)
  })
  if (!place) throw new MessageError(msg('assemble.flex.error.noRoom'))
  const rings = jointRings(place, flex.axis, g)
  const frame = jointFrame(flex.axis)
  const { x, y, z } = frame
  const r = place.size / 2
  const R = rings.plus.R
  const toWorld = (m: Manifold) => keep(m.transform([...x, 0, ...y, 0, ...z, 0, ...place.at, 1]))

  // How far the piece reaches below the joint, and the face to every side.
  const box = whole.boundingBox()
  const size = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2])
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
    const w = 2 * (R + r + by)
    // Grown upward too: the shoulders of the fin are square.
    const slab = keep(keep(wasm.Manifold.cube([w, 2 * (r + by), down + by])).translate([-R / 2 - w / 2, -(r + by), -down]))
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
    return toWorld(keep(solid.translate([0, 0, -h])))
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
  const ownLegs = keep(keep(toWorld(legs(0)).intersect(whole)).subtract(finRoom))
  const minusLeft = keep(keep(minus.subtract(lean(1))).subtract(legRoom))
  const plusLeft = keep(keep(plus.subtract(lean(-1))).subtract(finRoom))
  const minusDone = withoutScraps(wasm, minus, keep(minusLeft.add(ownFin)), made)
  const plusDone = withoutScraps(wasm, plus, keep(plusLeft.add(ownLegs)), made)
  if (!holdsRing(wasm, minusDone, rings.minus, made) || !holdsRing(wasm, plusDone, rings.plus, made)) {
    throw new MessageError(msg('assemble.flex.error.noRoom'))
  }
  return { plus: plusDone, minus: minusDone, rings }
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
