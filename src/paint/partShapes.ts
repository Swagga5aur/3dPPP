// SPDX-License-Identifier: AGPL-3.0-only
// Parts shaped alike: the claws of a paw, the teeth of a jaw, the spikes
// down an arm — one coloured, the rest found by their shape and offered to
// colour the same.
//
// A part's shape is told by what stays the same however it is turned,
// moved or mirrored, so a claw on the left hand matches one on the right:
//   - its size, the square root of its area;
//   - its proportions, the spread of its surface along its three main axes
//     (the eigenvalues of the area-weighted second moment of its triangles'
//     middles), longest first — a claw long and thin, a button round;
//   - how open it is, the length of its area-weighted mean normal: a flat
//     patch is 1, a claw or a finger wrapped round on itself near 0;
//   - its profile, how its area lies from its middle outward, in rings: a
//     tapering claw has little near its tip, a ball much at one distance.
// Two parts are alike when each of these is within the tolerance asked:
// every measure, not a sum, so a tooth twice a claw's size is not made up
// for by its being as thin.

import { symmetricEigen } from './eigen'

/** Rings a part's profile is told in. */
const PROFILE_RINGS = 8
/** The profile reaches out to this many times the part's longest spread;
 *  further is the last ring. */
const PROFILE_REACH = 3

export interface PartShape {
  /** The part's area. */
  area: number
  /** The spread of its surface along its main axes, longest first. */
  spread: [number, number, number]
  /** The length of its area-weighted mean normal: 1 flat, near 0 closed. */
  open: number
  /** The share of its area in each ring out from its middle. */
  profile: Float64Array
}

/** The shape of every part, `of` each triangle's part (−1 for none) among
 *  `count`. Two passes over the triangles, whatever the count. */
export function partShapes(positions: Float32Array, indices: Uint32Array, of: Int32Array, count: number): PartShape[] {
  const n = Math.floor(indices.length / 3)
  // Per part: area, the area-weighted sums of middles and of their
  // products, and of normals.
  const area = new Float64Array(count)
  const first = new Float64Array(count * 3)
  const second = new Float64Array(count * 6)
  const normal = new Float64Array(count * 3)
  const mid = new Float64Array(n * 3)
  const areas = new Float64Array(n)
  for (let t = 0; t < n; t++) {
    const p = of[t]
    if (p < 0 || p >= count) continue
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    // The cross product is the normal times twice the area.
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const w = Math.hypot(nx, ny, nz) / 2
    const x = (positions[a] + positions[b] + positions[c]) / 3
    const y = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3
    const z = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3
    mid[t * 3] = x
    mid[t * 3 + 1] = y
    mid[t * 3 + 2] = z
    areas[t] = w
    area[p] += w
    first[p * 3] += w * x
    first[p * 3 + 1] += w * y
    first[p * 3 + 2] += w * z
    second[p * 6] += w * x * x
    second[p * 6 + 1] += w * x * y
    second[p * 6 + 2] += w * x * z
    second[p * 6 + 3] += w * y * y
    second[p * 6 + 4] += w * y * z
    second[p * 6 + 5] += w * z * z
    normal[p * 3] += nx / 2
    normal[p * 3 + 1] += ny / 2
    normal[p * 3 + 2] += nz / 2
  }
  const centre = new Float64Array(count * 3)
  const shapes: PartShape[] = []
  for (let p = 0; p < count; p++) {
    const A = area[p]
    if (!(A > 0)) {
      shapes.push({ area: 0, spread: [0, 0, 0], open: 1, profile: new Float64Array(PROFILE_RINGS) })
      continue
    }
    const cx = first[p * 3] / A, cy = first[p * 3 + 1] / A, cz = first[p * 3 + 2] / A
    centre.set([cx, cy, cz], p * 3)
    const s = second.subarray(p * 6, p * 6 + 6)
    const xx = s[0] / A - cx * cx, xy = s[1] / A - cx * cy, xz = s[2] / A - cx * cz
    const yy = s[3] / A - cy * cy, yz = s[4] / A - cy * cz, zz = s[5] / A - cz * cz
    const values = symmetricEigen([
      [xx, xy, xz],
      [xy, yy, yz],
      [xz, yz, zz],
    ]).values.map((v) => Math.sqrt(Math.max(0, v)))
    values.sort((a, b) => b - a)
    shapes.push({
      area: A,
      spread: [values[0], values[1], values[2]],
      open: Math.min(1, Math.hypot(normal[p * 3], normal[p * 3 + 1], normal[p * 3 + 2]) / A),
      profile: new Float64Array(PROFILE_RINGS),
    })
  }
  for (let t = 0; t < n; t++) {
    const p = of[t]
    if (p < 0 || p >= count || !(area[p] > 0)) continue
    const reach = PROFILE_REACH * shapes[p].spread[0]
    const r = Math.hypot(mid[t * 3] - centre[p * 3], mid[t * 3 + 1] - centre[p * 3 + 1], mid[t * 3 + 2] - centre[p * 3 + 2])
    const ring = reach > 0 ? Math.min(PROFILE_RINGS - 1, Math.floor((r / reach) * PROFILE_RINGS)) : 0
    shapes[p].profile[ring] += areas[t] / area[p]
  }
  return shapes
}

/** The shape of the part made of `tris`. */
export function partShape(positions: Float32Array, indices: Uint32Array, tris: readonly number[]): PartShape {
  const of = new Int32Array(Math.floor(indices.length / 3)).fill(-1)
  for (const t of tris) of[t] = 0
  return partShapes(positions, indices, of, 1)[0]
}

/** How unlike two shapes are, as a share: the most any one measure differs
 *  by — size and proportions as ratios, openness and profile as amounts.
 *  0 the same; two parts are alike within a tolerance when this is at most
 *  it. */
export function unlike(a: PartShape, b: PartShape): number {
  if (!(a.area > 0) || !(b.area > 0)) return Infinity
  // A ratio's difference as a share: 1.3 times as big is 0.3 apart.
  const ratio = (x: number, y: number) => (x > 0 && y > 0 ? Math.max(x, y) / Math.min(x, y) - 1 : x === y ? 0 : Infinity)
  const size = ratio(Math.sqrt(a.area), Math.sqrt(b.area))
  // Proportions against the longest spread, so a part is judged by its
  // form; a sliver's thinnest spread is noise, and counts from a tenth.
  const floor = (s: [number, number, number]) => Math.max(s[0] * 0.1, 1e-12)
  const middle = ratio(Math.max(a.spread[1], floor(a.spread)) / a.spread[0], Math.max(b.spread[1], floor(b.spread)) / b.spread[0])
  const least = ratio(Math.max(a.spread[2], floor(a.spread)) / a.spread[0], Math.max(b.spread[2], floor(b.spread)) / b.spread[0])
  const open = Math.abs(a.open - b.open)
  // Half the sum of the rings' differences: the share of area that lies
  // at another distance, 0 to 1.
  let moved = 0
  for (let i = 0; i < PROFILE_RINGS; i++) moved += Math.abs(a.profile[i] - b.profile[i])
  return Math.max(size, middle, least, open, moved / 2)
}

/** The parts among `shapes` alike `example` within `tolerance`, likest
 *  first, but for those in `skip` — the example's own. */
export function alikeParts(example: PartShape, shapes: readonly PartShape[], tolerance: number, skip: ReadonlySet<number>): { part: number; unlike: number }[] {
  const out: { part: number; unlike: number }[] = []
  shapes.forEach((shape, part) => {
    if (skip.has(part)) return
    const d = unlike(example, shape)
    if (d <= tolerance) out.push({ part, unlike: d })
  })
  return out.sort((a, b) => a.unlike - b.unlike)
}
