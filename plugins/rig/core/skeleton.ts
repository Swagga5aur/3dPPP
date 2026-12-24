// SPDX-License-Identifier: AGPL-3.0-only
// A simple skeleton: joints placed inside the model, each joined to the one
// before it by a bone, and a pose — how far each joint is turned from where
// it was placed.
//
// A joint turns the bones that lead on from it, and everything beyond them.
// The first joint is the middle of the body and stays still, so a skeleton of
// one arm bends the arm and leaves the rest standing; the last joint of a
// limb is only its tip, with nothing beyond it to turn.

import type { Vec3 } from '../../../src/core/types'

/** x, y, z, w. */
export type Quat = readonly [number, number, number, number]

export interface Joint {
  /** Unique for the life of the skeleton. */
  id: number
  /** The joint its bone comes from; null for the first. */
  parent: number | null
  /** Where it was placed, in the frame the scan is shown in. */
  at: Vec3
  /** How sharply the surface bends about it: 0 soft, over a long stretch;
   *  1 stiff, in a crease. */
  stiff: number
}

/** Each turned joint's turn from where it was placed, in the model's axes,
 *  before those of the joints it hangs from. One not named is not turned. */
export type Pose = Readonly<Record<number, Quat>>

/** A move of the model's space: turned by `q`, then shifted by `t`. */
export interface Move {
  q: Quat
  t: Vec3
}

export const DEFAULT_STIFF = 0.5
/** More than any simple skeleton needs; each costs a pass over the body. */
export const MAX_JOINTS = 60

export const NO_TURN: Quat = [0, 0, 0, 1]

export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]
}

export const quatInverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

export function quatUnit(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3])
  return n > 0 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : NO_TURN
}

export function turn(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1])
  const ty = 2 * (q[2] * v[0] - q[0] * v[2])
  const tz = 2 * (q[0] * v[1] - q[1] * v[0])
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx]
}

/** The shortest turn that takes the direction of `a` to that of `b`, held to
 *  `most` radians. */
export function turnBetween(a: Vec3, b: Vec3, most = Math.PI): Quat {
  const la = Math.hypot(...a), lb = Math.hypot(...b)
  if (la < 1e-12 || lb < 1e-12) return NO_TURN
  let axis: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const sin = Math.hypot(...axis)
  const cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const angle = Math.min(most, Math.atan2(sin, cos))
  if (angle < 1e-9) return NO_TURN
  // Straight back: about anything square to it.
  if (sin < 1e-9 * la * lb) axis = Math.abs(a[0]) < 0.9 * la ? [0, -a[2], a[1]] : [a[2], 0, -a[0]]
  const n = Math.hypot(...axis), s = Math.sin(angle / 2) / n
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]
}

const DEG = Math.PI / 180

/** A turn as degrees about X, then Y, then Z. */
export function toAngles(q: Quat): Vec3 {
  const [x, y, z, w] = q
  const s = Math.max(-1, Math.min(1, 2 * (w * y - z * x)))
  return [Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) / DEG, Math.asin(s) / DEG, Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) / DEG]
}

export function fromAngles([x, y, z]: Vec3): Quat {
  const about = (k: number, deg: number): Quat => {
    const q: [number, number, number, number] = [0, 0, 0, Math.cos((deg * DEG) / 2)]
    q[k] = Math.sin((deg * DEG) / 2)
    return q
  }
  return quatMul(about(2, z), quatMul(about(1, y), about(0, x)))
}

export const jointOf = (joints: readonly Joint[], id: number | null): Joint | undefined => joints.find((j) => j.id === id)
export const childrenOf = (joints: readonly Joint[], id: number): Joint[] => joints.filter((j) => j.parent === id)

/** The joints with every one after the one it hangs from. */
export function inOrder(joints: readonly Joint[]): Joint[] {
  const out = joints.filter((j) => j.parent === null)
  for (let i = 0; i < out.length; i++) out.push(...childrenOf(joints, out[i].id))
  return out
}

/** Whether a joint can be turned: not the still first one, nor a tip. */
export const canTurn = (joints: readonly Joint[], id: number): boolean =>
  jointOf(joints, id)?.parent != null && joints.some((j) => j.parent === id)

/** Take a joint out, those beyond it joined to the one before it. Without
 *  the first, the first of those after it takes its place. */
export function withoutJoint(joints: readonly Joint[], id: number): Joint[] {
  const gone = jointOf(joints, id)
  if (!gone) return [...joints]
  const heir = gone.parent ?? childrenOf(joints, id)[0]?.id ?? null
  return joints
    .filter((j) => j.id !== id)
    .map((j) => (j.id === heir && gone.parent === null ? { ...j, parent: null } : j.parent === id ? { ...j, parent: heir } : j))
}

/** Where a pose takes the space round each joint. */
export function movesOf(joints: readonly Joint[], pose: Pose): Map<number, Move> {
  const moves = new Map<number, Move>()
  for (const j of inOrder(joints)) {
    const from = j.parent === null ? undefined : moves.get(j.parent)
    if (!from) {
      moves.set(j.id, { q: NO_TURN, t: [0, 0, 0] })
      continue
    }
    const at = moved(from, j.at)
    const q = quatUnit(quatMul(from.q, pose[j.id] ?? NO_TURN))
    const r = turn(q, j.at)
    moves.set(j.id, { q, t: [at[0] - r[0], at[1] - r[1], at[2] - r[2]] })
  }
  return moves
}

export function moved(m: Move, p: Vec3): Vec3 {
  const r = turn(m.q, p)
  return [r[0] + m.t[0], r[1] + m.t[1], r[2] + m.t[2]]
}

/** The joints that turn when `id` is dragged, the nearest first: up its limb,
 *  as far as the joint where another limb leaves — or, `one`, only the joint
 *  before it. Never the first. */
export function pivotsOf(joints: readonly Joint[], id: number, one: boolean): number[] {
  const out: number[] = []
  let at = jointOf(joints, jointOf(joints, id)?.parent ?? null)
  while (at && at.parent !== null) {
    if (out.length > 0 && childrenOf(joints, at.id).length > 1) break
    out.push(at.id)
    if (one) break
    at = jointOf(joints, at.parent)
  }
  return out
}

/** What the rings round a joint turn, and about which lines as posed: along
 *  the limb first, then the two across it. */
export interface Turning {
  pivot: number
  axes: Vec3[]
}

/** How joint `id` can be turned by hand. A tip turns nothing itself; the one
 *  before it can still twist the bone that ends there, as a wrist does,
 *  unless other limbs would go with it. */
export function turningOf(joints: readonly Joint[], pose: Pose, id: number): Turning | null {
  const joint = jointOf(joints, id)
  if (!joint || joint.parent === null) return null
  const tip = !canTurn(joints, id)
  const pivot = tip ? joint.parent : id
  if (tip && (!canTurn(joints, pivot) || childrenOf(joints, pivot).length > 1)) return null
  const from = jointOf(joints, pivot)!
  const kids = childrenOf(joints, pivot)
  const to = (p: Vec3): Vec3 => [p[0] - from.at[0], p[1] - from.at[1], p[2] - from.at[2]]
  const unit = (v: Vec3): Vec3 | null => {
    const n = Math.hypot(...v)
    return n > 1e-9 ? [v[0] / n, v[1] / n, v[2] / n] : null
  }
  // Between the limbs where several leave, unless they pull straight apart.
  const ways = kids.map((k) => unit(to(k.at)) ?? ([0, 0, 0] as Vec3))
  const along = unit([0, 1, 2].map((k) => ways.reduce((s, w) => s + w[k], 0)) as Vec3) ?? ways.find((w) => Math.hypot(...w) > 0)
  if (!along) return null
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const size = along.map(Math.abs), least = size.indexOf(Math.min(...size))
  const one = unit(cross(along, [0, 1, 2].map((k) => (k === least ? 1 : 0)) as Vec3))!
  const q = movesOf(joints, pose).get(pivot)!.q
  return { pivot, axes: (tip ? [along] : [along, one, cross(along, one)]).map((a) => turn(q, a)) }
}

/** The pose with joint `pivot` turned further, `angle` radians about a line
 *  as posed. */
export function turnedAbout(joints: readonly Joint[], pose: Pose, pivot: number, axis: Vec3, angle: number): Pose {
  const joint = jointOf(joints, pivot)
  if (!joint || joint.parent === null) return pose
  const s = Math.sin(angle / 2)
  const by: Quat = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]
  const moves = movesOf(joints, pose)
  return { ...pose, [pivot]: quatUnit(quatMul(quatInverse(moves.get(joint.parent)!.q), quatMul(by, moves.get(pivot)!.q))) }
}

/** The pose with joint `id` brought to `target`, or as near as its limb
 *  reaches, each pivot turned a little at a time so that the bend is shared
 *  along the limb (cyclic coordinate descent). */
export function reach(joints: readonly Joint[], pose: Pose, id: number, target: Vec3, one = false): Pose {
  const pivots = pivotsOf(joints, id, one)
  const end = jointOf(joints, id)
  if (!end || pivots.length === 0) return pose
  const out: Record<number, Quat> = { ...pose }
  const most = pivots.length === 1 ? Math.PI : 0.25
  let last = Infinity
  for (let round = 0; round < 80; round++) {
    for (const p of pivots) {
      const joint = jointOf(joints, p)!
      const moves = movesOf(joints, out)
      const tip = moved(moves.get(id)!, end.at)
      const at = moved(moves.get(p)!, joint.at)
      const by = turnBetween([tip[0] - at[0], tip[1] - at[1], tip[2] - at[2]], [target[0] - at[0], target[1] - at[1], target[2] - at[2]], most)
      // The turn is made in the posed frame; the pose keeps it as it stands
      // before the joints above.
      const above = moves.get(joint.parent!)!.q
      out[p] = quatUnit(quatMul(quatInverse(above), quatMul(by, moves.get(p)!.q)))
    }
    const tip = moved(movesOf(joints, out).get(id)!, end.at)
    const off = Math.hypot(tip[0] - target[0], tip[1] - target[1], tip[2] - target[2])
    if (off < 1e-4 || Math.abs(last - off) < 1e-6) break
    last = off
  }
  return out
}
