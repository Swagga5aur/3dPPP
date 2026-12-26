// SPDX-License-Identifier: AGPL-3.0-only
// A hinge across a cut, printed in place: a tongue on the − piece stands in a
// slot of the + piece, and is held there about a level line — by a cone from
// either side of the slot into a dimple of the tongue, or by a pin through it.
//
// The tongue and the slot run down to the piece's foot, so nothing of them
// hangs; above, they end over the nose where there is enough of the piece left
// to close the slot, and else run out of its top. The cones' sides slope at 45°, and the pin is a bridge the slot's
// width long. The tongue's nose is round about the line it swings about, and
// falls back above and below by the bend: swung as far as that, it comes no
// further forward than its nose, so the slot's back is one flat wall. The two
// cut faces lean back from each other by half the bend each.
//
// That is a hinge that starts at the cut. With the cut through its middle the
// line it swings about lies on the cut itself: the slot's two sides stand out
// past the cut as the tongue does the other way, each in a pocket of the −
// piece, and the hinge reaches half as far into either piece.
//
// Every measure is a share of the thickness and the gap, so a hinge of a
// piece made larger is the same hinge made larger.

import type { Manifold, ManifoldToplevel } from 'manifold-3d'
import type { Vec3 } from '../../../src/core/types'
import type { FlexPlace, Inside, JointRing } from './flexJoint'

export type HingeStyle = 'cone' | 'pin'

export interface HingeShape {
  /** The tongue's thickness, along the line it swings about. */
  tongue: number
  /** The round of its nose, about that line. */
  nose: number
  /** How much of the piece should be left either side of the slot. */
  cheek: number
  /** How far that line lies from the cut, into the + piece: 0 with the cut
   *  through the hinge's middle. */
  ahead: number
  /** A cone's height, and its radius where it leaves the slot's side; or the
   *  pin's radius. */
  lock: number
  /** The radius of the dimple or the hole where the tongue's side has it. */
  mouth: number
}

export function hingeShape(style: HingeStyle, size: number, gap: number, middle = false): HingeShape {
  const ahead = (nose: number) => (middle ? 0 : nose + gap)
  const cheek = 0.75 * size
  if (style === 'pin') {
    const lock = 0.8 * size
    const mouth = lock + gap
    const nose = mouth + 0.8 * size
    return { tongue: 1.6 * size, nose, cheek, ahead: ahead(nose), lock, mouth }
  }
  // It has to reach well past the gap to hold.
  const lock = Math.max(0.75 * size, gap + 0.35 * size)
  // The dimple is the cone moved out by the gap, square to its sloping side.
  const mouth = lock + (Math.SQRT2 - 1) * gap
  const nose = Math.max(1.25 * size, mouth + 0.4 * size)
  return { tongue: 1.5 * size, nose, cheek, ahead: ahead(nose), lock, mouth }
}

/** From the middle to the slot's side. */
const slotSide = (h: HingeShape, gap: number) => h.tongue / 2 + gap

/** What a hinge needs of the cut's face from its middle: along the line it
 *  swings about, and square to it. */
export const hingeNeeds = (h: HingeShape, gap: number) => ({ side: slotSide(h, gap) + h.cheek + (h.ahead === 0 ? 1.3 * gap : 0), up: h.nose })

/** How far it reaches into the + piece, or from its middle into either. */
export const hingeDepth = (h: HingeShape, gap: number) => h.ahead + h.nose + gap + h.cheek

type Frame = { x: Vec3; y: Vec3; z: Vec3 }

const from = (at: Vec3, f: Frame, a: number, b: number, c: number): Vec3 =>
  [0, 1, 2].map((k) => at[k] + a * f.x[k] + b * f.y[k] + c * f.z[k]) as Vec3

/** What holds a hinge together: the tongue's eye, a ring, and what stands in
 *  it, a rod from either side of the slot. */
export function hingeRings(style: HingeStyle, h: HingeShape, at: Vec3, f: Frame, gap: number): { minus: JointRing; plus: JointRing } {
  const line = from(at, f, h.ahead, 0, 0)
  const rim = h.nose - h.mouth
  const out = slotSide(h, gap) + 0.6 * h.cheek
  return {
    minus: { at: line, axis: f.y, R: h.mouth + rim / 2, r: rim / 2 },
    plus: {
      at: line,
      axis: f.y,
      R: 0,
      r: style === 'pin' ? h.lock : h.lock / 2,
      rod: [style === 'pin' ? 0 : slotSide(h, gap) - h.lock / 2, out],
    },
  }
}

/** Whether the piece holds a hinge: the tongue's nose, both cheeks round the
 *  lock, and the wall behind the slot that joins them. */
export function hingeInside(inside: Inside, h: HingeShape, at: Vec3, f: Frame, gap: number): boolean {
  const is = (a: number, b: number, c: number) => inside(...from(at, f, a, b, c))
  const cheek = slotSide(h, gap) + 0.6 * h.cheek
  const back = h.ahead + h.nose + gap + 0.6 * h.cheek
  for (const b of [-cheek, 0, cheek]) if (!is(back, b, 0) || (h.ahead === 0 && !is(-back, b, 0))) return false
  for (let i = 0; i < 16; i++) {
    const c = Math.cos((Math.PI * i) / 8)
    const s = Math.sin((Math.PI * i) / 8)
    for (const side of [-1, 1]) {
      if (!is(h.ahead + 0.95 * h.nose * c, side * 0.48 * h.tongue, 0.95 * h.nose * s)) return false
      if (!is(h.ahead + h.lock * c, side * cheek, h.lock * s)) return false
    }
  }
  return true
}

const AROUND = 48

/** Make a hinge between the two sides of a cut. `whole` is the piece before
 *  it, `points` those of the cut's face: the cut faces lean
 *  back as far as it runs, and no further, or a leg beside the cut would go. */
export function makeHinge(
  wasm: ManifoldToplevel,
  whole: Manifold,
  plus: Manifold,
  minus: Manifold,
  style: HingeStyle,
  place: FlexPlace,
  f: Frame,
  gap: number,
  bend: number,
  points: ArrayLike<number>,
  keep: (m: Manifold) => Manifold,
): { plus: Manifold; minus: Manifold } {
  const h = hingeShape(style, place.size, gap, place.span === 'middle')
  const b = (bend * Math.PI) / 180
  const half = Math.tan(b / 2)
  // How far the face runs from the place: across the cut, along the line, up.
  const far = [0, 0, 0]
  for (let i = 0; i < points.length; i += 3) {
    ;[f.x, f.y, f.z].forEach((d, k) => {
      far[k] = Math.max(far[k], Math.abs((points[i] - place.at[0]) * d[0] + (points[i + 1] - place.at[1]) * d[1] + (points[i + 2] - place.at[2]) * d[2]))
    })
  }
  const [bow, along, tall] = far.map((d) => d + 0.5)

  // Everything is made with x across the cut, y up and z along the line.
  const toWorld = (m: Manifold) => keep(m.transform([...f.x, 0, ...f.z, 0, -f.y[0], -f.y[1], -f.y[2], 0, ...place.at, 1]))
  /** An outline, `wide` thick about the middle. */
  const plate = (outline: [number, number][], wide: number, within?: [number, number][]) => {
    let section = new wasm.CrossSection([outline])
    if (within) {
      const box = new wasm.CrossSection([within])
      const both = section.intersect(box)
      section.delete()
      box.delete()
      section = both
    }
    const solid = keep(section.extrude(wide))
    section.delete()
    return keep(solid.translate([0, 0, -wide / 2]))
  }
  const box = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

  // Swung, what of the tongue lies in the slot rises by `lift` at the most.
  // The tongue runs a little past the face's own edge, as the piece may swell
  // past the cut; what stands out of the piece is taken off.
  const depth = h.ahead + h.nose
  const lift = Math.max(h.ahead, h.nose) * Math.sin(b) + gap
  const [under, over] = place.reach ?? [tall, tall]
  const below = under + depth
  const above = over > h.nose + lift + place.size ? h.nose : over + depth
  const root = gap / 2 + Math.max(below, above) * half + place.size
  const nose: [number, number][] = []
  const steps = Math.max(4, Math.ceil(bend / 4))
  for (let i = -steps; i <= steps; i++) nose.push([h.ahead + h.nose * Math.cos((b * i) / steps), h.nose * Math.sin((b * i) / steps)])
  const slopeAt = (y: number) => h.ahead + h.nose * Math.cos(b) - (y - h.nose * Math.sin(b)) * Math.tan(b)
  const back = Math.min(-root, slopeAt(below), slopeAt(above)) - 1
  const profile: [number, number][] = [[back, -below], [slopeAt(below), -below], ...nose, [slopeAt(above), above], [back, above]]
  const tongueWhole = keep(toWorld(plate(profile, h.tongue, box(-root, depth + 1, -below - 1, above + 1))).intersect(whole))

  const slot = toWorld(plate(box(-bow - gap, depth + gap, -below - lift, above + lift), 2 * slotSide(h, gap)))

  const lean = (sign: 1 | -1) => {
    const s = tall + depth
    const v: [number, number][] = [[-gap / 2, 0], [-gap / 2 - s * half, -s], [bow, -s], [bow, s], [-gap / 2 - s * half, s]]
    return toWorld(plate(sign > 0 ? v : v.map(([x, y]): [number, number] => [-x, y]).reverse(), 2 * (along + depth)))
  }

  const side = slotSide(h, gap)
  // The slot's sides, standing out past the cut as the tongue does, and the
  // pockets they stand in.
  const lugs: Manifold[] = []
  const pockets: Manifold[] = []
  if (h.ahead === 0) {
    const mirrored = (o: [number, number][]) => o.map(([x, y]): [number, number] => [-x, y]).reverse()
    for (const to of [-1, 1]) {
      const beside = (m: Manifold, off: number) => toWorld(keep(m.translate([0, 0, to * off])))
      lugs.push(keep(beside(plate(mirrored(profile), h.cheek, mirrored(box(-root, depth + 1, -below - 1, above + 1))), side + h.cheek / 2).intersect(whole)))
      pockets.push(beside(plate(mirrored(box(-bow - gap, depth + gap, -below - lift, above + lift)), h.cheek + 2 * gap), side + h.cheek / 2))
    }
  }
  /** On the line the hinge swings about. */
  const onLine = (m: Manifold) => toWorld(keep(m.translate([h.ahead, 0, 0])))
  /** The cone from the slot's one side, its tip moved out by `by`. */
  const cone = (by: number, dir: 1 | -1) => {
    const tip = side - h.lock - by
    const base = side + 0.3 * h.cheek
    // Manifold makes a cone that ends in a point, not one that starts in one.
    const down = keep(keep(wasm.Manifold.cylinder(base - tip, base - tip, 0, AROUND)).translate([0, 0, -base]))
    return onLine(dir < 0 ? down : keep(down.rotate([180, 0, 0])))
  }
  const rod = (r: number, length: number) => onLine(keep(wasm.Manifold.cylinder(length, r, r, AROUND, true)))
  const lock = style === 'pin' ? rod(h.lock, 2 * (side + 0.8 * h.cheek)) : keep(cone(0, 1).add(cone(0, -1)))
  const room = style === 'pin' ? rod(h.mouth, 2 * side) : keep(cone(Math.SQRT2 * gap, 1).add(cone(Math.SQRT2 * gap, -1)))

  return {
    // With the cut through the middle the lock goes into the piece itself,
    // behind the tongue: its room is taken from both.
    minus: keep(keep(keep(wasm.Manifold.difference([minus, lean(1), ...pockets])).add(tongueWhole)).subtract(room)),
    plus: keep(wasm.Manifold.union([keep(wasm.Manifold.difference([plus, lean(-1), slot])), ...lugs, keep(lock.intersect(whole))])),
  }
}
