// SPDX-License-Identifier: AGPL-3.0-only
// The two sides of a figure: the plane between them, found from its shape,
// which joints are each other's like across it, and what is done to one joint
// done to the other as well.

import type { Vec3 } from '../../../src/core/types'
import { AIR, type Body } from './body'
import { childrenOf, inOrder, jointOf, withoutJoint, type Joint, type Pose, type Quat } from './skeleton'

/** The plane square to an axis at this place along it. */
export interface Sides {
  axis: 0 | 1 | 2
  at: number
  /** Joints this near each other's reflection are a pair. */
  near: number
}

/** A place this share of `near` from the plane is on it. */
const ON_PLANE = 0.3
/** Planes no further than this from the best are about as good. */
const AS_GOOD = 0.05

/** The plane a body is most alike across, if at least this share of it has
 *  its like there. */
export function sidesOf({ lo, h, nx, ny, nz, kind }: Body, least: number): Sides | null {
  const n = [nx, ny, nz], on = [1, nx, nx * ny]
  const planes: { a: number; sum: number; like: number; wide: number }[] = []
  for (const a of [0, 1, 2]) {
    // The plane through the middle of the box, or a cell or two off it, as
    // twice its place in cells; how many cells of the body have their like
    // across it.
    let first = n[a], last = 0
    for (let c = 0; c < kind.length; c++) {
      if (kind[c] === AIR) continue
      const x = Math.floor(c / on[a]) % n[a]
      if (x < first) first = x
      if (x > last) last = x
    }
    for (let sum = first + last - 2; sum <= first + last + 2; sum++) {
      let all = 0, like = 0
      for (let c = 0; c < kind.length; c += 7) {
        if (kind[c] === AIR) continue
        all++
        const x = Math.floor(c / on[a]) % n[a], m = sum - x
        if (m >= 0 && m < n[a] && kind[c + (m - x) * on[a]] !== AIR) like++
      }
      if (all > 0 && like / all > least) planes.push({ a, sum, like: like / all, wide: last - first })
    }
  }
  // A thin figure can be as alike front to back: among those about as good,
  // the sides are what it spreads its arms or wings to.
  const best = Math.max(...planes.map((p) => p.like))
  const [found] = planes.filter((p) => p.like > best - AS_GOOD).sort((p, q) => q.wide - p.wide || q.like - p.like)
  if (!found) return null
  return { axis: found.a as Sides['axis'], at: lo[found.a] + ((found.sum + 1) * h) / 2, near: 0.07 * h * Math.hypot(nx, ny, nz) }
}

export const across = ({ axis, at }: Sides, p: Vec3): Vec3 => p.map((x, k) => (k === axis ? 2 * at - x : x)) as Vec3
export const onto = ({ axis, at }: Sides, p: Vec3): Vec3 => p.map((x, k) => (k === axis ? at : x)) as Vec3
/** A turn as a mirror shows it. */
export const turnAcross = ({ axis }: Sides, q: Quat): Quat => [0, 1, 2, 3].map((k) => (k === axis || k === 3 ? q[k] : -q[k])) as unknown as Quat

const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Each joint's like on the other side: itself in the middle, and none where
 *  the skeleton has it on one side alone. Told by place among the joints that
 *  hang from a pair, so two limbs near each other are not mixed up. */
export function twinsOf(joints: readonly Joint[], sides: Sides): Map<number, number> {
  const twins = new Map<number, number>()
  const nearest = (p: Vec3, among: readonly Joint[]): Joint | null => {
    let best: Joint | null = null, d = sides.near
    for (const j of among) if (apart(j.at, p) < d) [best, d] = [j, apart(j.at, p)]
    return best
  }
  for (const j of inOrder(joints)) {
    if (j.parent === null) {
      twins.set(j.id, j.id)
      continue
    }
    const beside = twins.get(j.parent)
    if (beside === undefined) continue
    const like = nearest(across(sides, j.at), childrenOf(joints, beside))
    if (like && nearest(across(sides, like.at), childrenOf(joints, j.parent)) === j) twins.set(j.id, like.id)
  }
  return twins
}

/** A joint placed after `parent`, and its like on the other side; one alone in
 *  the middle, or where `parent` has no like. The one placed comes first. */
export function placedBoth(joints: readonly Joint[], sides: Sides, fresh: Joint): Joint[] {
  const middle = Math.abs(fresh.at[sides.axis] - sides.at) < ON_PLANE * sides.near
  if (fresh.parent === null) return [middle ? { ...fresh, at: onto(sides, fresh.at) } : fresh]
  const beside = twinsOf(joints, sides).get(fresh.parent)
  if (beside === undefined) return [fresh]
  if (beside === fresh.parent && middle) return [{ ...fresh, at: onto(sides, fresh.at) }]
  return [fresh, { ...fresh, id: fresh.id + 1, parent: beside, at: across(sides, fresh.at) }]
}

/** Joint `id` moved to `at`, its like opposite; one in the middle stays there. */
export function movedBoth(joints: readonly Joint[], sides: Sides, id: number, at: Vec3): Joint[] {
  const twin = twinsOf(joints, sides).get(id)
  const to = twin === id ? onto(sides, at) : at
  return joints.map((j) => (j.id === id ? { ...j, at: to } : j.id === twin ? { ...j, at: across(sides, at) } : j))
}

/** `next` with every turn that is not as in `was` made on the other side too.
 *  A joint in the middle turns as it likes: a head looks to one side. */
export function posedBoth(joints: readonly Joint[], sides: Sides, was: Pose, next: Pose): Pose {
  const twins = twinsOf(joints, sides)
  const out: Record<number, Quat> = { ...next }
  for (const { id } of joints) {
    const twin = twins.get(id)
    if (next[id] === was[id] || twin === undefined || twin === id) continue
    if (next[id]) out[twin] = turnAcross(sides, next[id])
    else delete out[twin]
  }
  return out
}

/** Joints taken out, one after the other. */
export const withoutJoints = (joints: readonly Joint[], ids: readonly number[]): Joint[] => ids.reduce((left, id) => withoutJoint(left, id), [...joints])

/** `id` and its like, or it alone. */
export function pairOf(joints: readonly Joint[], sides: Sides | null, id: number): number[] {
  const twin = sides && jointOf(joints, id) ? twinsOf(joints, sides).get(id) : undefined
  return twin === undefined || twin === id ? [id] : [id, twin]
}
