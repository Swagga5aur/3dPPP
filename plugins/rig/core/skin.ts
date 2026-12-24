// SPDX-License-Identifier: AGPL-3.0-only
// The surface bent by the skeleton: how much of each joint's turn every
// vertex takes, from how far it is from the bones (core/bind.ts), and the
// vertices where a pose puts them.
//
// At each joint the surface goes over from the bones before it to those
// beyond it, halfway where both are as near, over a stretch as long as the
// limb is thick there, or shorter the stiffer the joint. How far past the
// halfway line a vertex lies is read off the two distances: it is the third
// side of the right-angled triangle they make with it. Turns
// are blended as dual quaternions — Kavan, Collins, Žára and O'Sullivan,
// "Skinning with dual quaternions", 2007 — which keep a bent elbow or a
// twisted wrist round where blending positions would pinch it flat.

import { inOrder, type Joint, type Move } from './skeleton'
import type { Binding, BoneGroup } from './bind'

/** Per vertex, the joints it follows and how much: those of vertex v from
 *  start[v] to start[v + 1]. `joint` counts in `joints`. */
export interface Skin {
  joints: number[]
  start: Uint32Array
  joint: Uint8Array
  weight: Float32Array
}

/** A joint with bones leading on from it moves them; a tip moves none. */
export function boneGroups(joints: readonly Joint[]): BoneGroup[] {
  return inOrder(joints).flatMap((j) => {
    const bones = joints.filter((c) => c.parent === j.id).map((c): [Joint['at'], Joint['at']] => [j.at, c.at])
    return bones.length > 0 ? [{ joint: j.id, bones }] : []
  })
}

/** How far either way a joint bends, by the thickness of the limb. */
const bendOver = (stiff: number) => 0.1 + 3 * (1 - stiff) ** 2

/** And a little more the further off the bones are, where the line between
 *  two of them is less sure. */
const FURTHER = 0.1

/** Less of a joint than this is none. */
const LEAST = 0.003

export function skinWeights({ joints: ids, far, loose, thick }: Binding, joints: readonly Joint[]): Skin {
  const g = ids.length, n = g > 0 ? far.length / g : 0
  const of = ids.map((id) => joints.find((j) => j.id === id)!)
  // Every group's parent has a bone, so is a group itself, and comes first.
  const parent = of.map((j) => (j.parent === null ? -1 : ids.indexOf(j.parent)))
  const kids = ids.map((_, i) => ids.flatMap((_, c) => (parent[c] === i ? [c] : [])))
  const over = of.map((j, i) => bendOver(j.stiff) * thick[i])
  const start = new Uint32Array(n + 1)
  let joint = new Uint8Array(n * 2), weight = new Float32Array(n * 2), used = 0
  const own = new Float64Array(g), beyond = new Float64Array(g), rest = new Float64Array(g), share = new Float64Array(g)
  for (let v = 0; v < n; v++) {
    for (let i = 0; i < g; i++) {
      own[i] = far[v * g + i]
      beyond[i] = own[i]
    }
    for (let i = g - 1; i > 0; i--) if (beyond[i] < beyond[parent[i]]) beyond[parent[i]] = beyond[i]
    share[0] = 1
    rest[0] = Infinity
    // How much of the vertex lies beyond each joint, from the first out.
    for (let i = 0; i < g; i++) {
      let sum = 0
      for (const c of kids[i]) {
        let others = Math.min(rest[i], own[i])
        for (const s of kids[i]) if (s !== c && beyond[s] < others) others = beyond[s]
        rest[c] = others
        const past = Math.sign(others - beyond[c]) * Math.sqrt(Math.abs(others * others - beyond[c] * beyond[c]))
        const x = Math.max(0, Math.min(1, 0.5 + past / (2 * (over[c] + FURTHER * others))))
        share[c] = Math.min(share[i], x * x * (3 - 2 * x))
        sum += share[c]
      }
      if (sum > share[i]) for (const c of kids[i]) share[c] *= share[i] / sum
    }
    if (used + g > joint.length) {
      const j2 = new Uint8Array(joint.length * 2 + g), w2 = new Float32Array(weight.length * 2 + g)
      j2.set(joint)
      w2.set(weight)
      joint = j2
      weight = w2
    }
    const first = used
    let total = 0
    for (let i = 0; i < g; i++) {
      let w = share[i]
      for (const c of kids[i]) w -= share[c]
      // What the limbs let go of stays with the first joint, which is still.
      w *= 1 - loose[v]
      if (i === 0) w += loose[v]
      if (w < LEAST) continue
      joint[used] = i
      weight[used++] = w
      total += w
    }
    for (let i = first; i < used; i++) weight[i] /= total
    start[v + 1] = used
  }
  return { joints: ids, start, joint: joint.slice(0, used), weight: weight.slice(0, used) }
}

/** The vertices where the moves of the joints put them. */
export function bend(positions: Float32Array, skin: Skin, moves: ReadonlyMap<number, Move>, out = new Float32Array(positions.length)): Float32Array {
  const g = skin.joints.length
  // Each move as a dual quaternion: its turn, and half its shift times it.
  const dq = new Float64Array(g * 8)
  skin.joints.forEach((id, i) => {
    const { q: [x, y, z, w], t: [a, b, c] } = moves.get(id)!
    dq.set([x, y, z, w, 0.5 * (a * w + b * z - c * y), 0.5 * (b * w + c * x - a * z), 0.5 * (c * w + a * y - b * x), -0.5 * (a * x + b * y + c * z)], i * 8)
  })
  const { start, joint, weight } = skin
  for (let v = 0, n = positions.length / 3; v < n; v++) {
    const s = start[v], e = start[v + 1]
    let o = joint[s] * 8
    let x = dq[o], y = dq[o + 1], z = dq[o + 2], w = dq[o + 3], a = dq[o + 4], b = dq[o + 5], c = dq[o + 6], d = dq[o + 7]
    if (e - s > 1) {
      const fx = x, fy = y, fz = z, fw = w
      const k0 = weight[s]
      x *= k0; y *= k0; z *= k0; w *= k0; a *= k0; b *= k0; c *= k0; d *= k0
      for (let i = s + 1; i < e; i++) {
        o = joint[i] * 8
        // A turn and its opposite are the same: the one on the near side.
        const k = fx * dq[o] + fy * dq[o + 1] + fz * dq[o + 2] + fw * dq[o + 3] < 0 ? -weight[i] : weight[i]
        x += k * dq[o]; y += k * dq[o + 1]; z += k * dq[o + 2]; w += k * dq[o + 3]
        a += k * dq[o + 4]; b += k * dq[o + 5]; c += k * dq[o + 6]; d += k * dq[o + 7]
      }
      const len = 1 / Math.sqrt(x * x + y * y + z * z + w * w)
      x *= len; y *= len; z *= len; w *= len; a *= len; b *= len; c *= len; d *= len
    }
    const px = positions[v * 3], py = positions[v * 3 + 1], pz = positions[v * 3 + 2]
    const tx = 2 * (y * pz - z * py), ty = 2 * (z * px - x * pz), tz = 2 * (x * py - y * px)
    out[v * 3] = px + w * tx + y * tz - z * ty + 2 * (w * a - d * x + y * c - z * b)
    out[v * 3 + 1] = py + w * ty + z * tx - x * tz + 2 * (w * b - d * y + z * a - x * c)
    out[v * 3 + 2] = pz + w * tz + x * ty - y * tx + 2 * (w * c - d * z + x * b - y * a)
  }
  return out
}

/** The joint each vertex follows alone, or −1 where it follows several. */
export function aloneWith(skin: Skin): Int16Array {
  return Int16Array.from({ length: skin.start.length - 1 }, (_, v) => (skin.start[v + 1] - skin.start[v] === 1 ? skin.joint[skin.start[v]] : -1))
}
