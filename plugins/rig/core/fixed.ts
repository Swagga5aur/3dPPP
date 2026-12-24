// SPDX-License-Identifier: AGPL-3.0-only
// The parts of the model painted to stay still, or to go with one joint whole:
// which vertices they are, how the surface goes over from them to what the
// joints move, and the skin with them held. The first joint never moves, so
// what stays still follows it.

import { Queue } from '../../../src/paint/spread'
import { closestDist2, TriangleGrid, type PaintNode, type TrianglePaint, type V3 } from '../../../src/paint/trianglePaint'
import type { Skin } from './skin'

/** The furthest the surface takes to go over, as a share of the model's
 *  diagonal. */
const FURTHEST = 0.3

/** The label at a triangle's k-th corner: its children keep their corners'
 *  order, so corner k is the k-th child's own. */
function atCorner(node: PaintNode, k: number): number {
  while (typeof node !== 'number') node = node[k]
  return node
}

/** The label each vertex of a model is painted with, 0 for none. The model is
 *  the painted scan, or the scan cut finer along its colours: its first
 *  vertices are then the scan's, in order, and the others lie on the scan's
 *  triangles. */
export function fixedVertices(area: TrianglePaint, positions: Float32Array): Uint8Array {
  const own = area.vertexPositions(), idx = area.indices
  const scan = new Uint8Array(own.length / 3)
  for (let t = 0; t < area.triangles; t++) {
    const node = area.node(t)
    if (node === 0) continue
    let any = false
    for (let k = 0; k < 3; k++) {
      const label = atCorner(node, k)
      if (label === 0) continue
      scan[idx[t * 3 + k]] = label
      any = true
    }
    // Painted in its middle alone, a triangle larger than the brush: only
    // its corners can be held, so they are.
    if (!any) area.forEachPiece(t, (_a, _b, _c, label) => {
      for (let k = 0; k < 3; k++) scan[idx[t * 3 + k]] = label
    })
  }
  const n = positions.length / 3, out = new Uint8Array(n)
  let grid: TriangleGrid | null = null
  const near = 1e-5 * diagonal(own)
  for (let v = 0; v < n; v++) {
    const p: V3 = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
    if (v < scan.length && p[0] === own[v * 3] && p[1] === own[v * 3 + 1] && p[2] === own[v * 3 + 2]) {
      out[v] = scan[v]
      continue
    }
    grid ??= new TriangleGrid(own, idx)
    let best = -1, bestD = Infinity
    for (const t of grid.query([p[0] - near, p[1] - near, p[2] - near], [p[0] + near, p[1] + near, p[2] + near])) {
      const [a, b, c] = corners(own, idx, t)
      const d = closestDist2(p, a, b, c)
      if (d < bestD) [best, bestD] = [t, d]
    }
    if (best < 0) continue
    const node = area.node(best)
    out[v] = typeof node === 'number' ? node : area.labelAt(best, weightsAt(p, ...corners(own, idx, best)))
  }
  return out
}

const corners = (p: Float32Array, idx: Uint32Array, t: number): [V3, V3, V3] =>
  [0, 1, 2].map((k): V3 => {
    const v = idx[t * 3 + k] * 3
    return [p[v], p[v + 1], p[v + 2]]
  }) as [V3, V3, V3]

/** A place on a triangle as weights of its corners. */
function weightsAt(p: V3, a: V3, b: V3, c: V3): V3 {
  const u = [0, 1, 2].map((k) => b[k] - a[k]), v = [0, 1, 2].map((k) => c[k] - a[k]), w = [0, 1, 2].map((k) => p[k] - a[k])
  const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2]
  const uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), wu = dot(w, u), wv = dot(w, v)
  const det = uu * vv - uv * uv
  if (!(det > 0)) return [1, 0, 0]
  const t = (vv * wu - uv * wv) / det, s = (uu * wv - uv * wu) / det
  return [1 - t - s, t, s]
}

function diagonal(p: Float32Array): number {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    const k = i % 3
    if (p[i] < lo[k]) lo[k] = p[i]
    if (p[i] > hi[k]) hi[k] = p[i]
  }
  return p.length === 0 ? 0 : Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
}

/** How firmly each vertex is held by the paint, and by which label's. */
export interface Hold {
  still: Float32Array
  label: Uint8Array
}

/** 1 where painted, falling to 0 along the surface round it, over a stretch
 *  that grows with `soft` (0 to 1). Along the surface, so that a fixed leg
 *  does not hold the tail beside it. */
export function stillness(positions: Float32Array, indices: Uint32Array, fixed: Uint8Array, soft: number): Hold {
  const label = fixed.slice()
  const still = Float32Array.from(fixed, (f) => (f > 0 ? 1 : 0))
  const reach = FURTHEST * soft * soft * diagonal(positions)
  if (!(reach > 0)) return { still, label }
  // Each vertex's neighbours, an edge listed once from each triangle at it.
  const n = fixed.length, start = new Uint32Array(n + 1)
  for (const v of indices) start[v + 1] += 2
  for (let v = 0; v < n; v++) start[v + 1] += start[v]
  const fill = start.slice(), next = new Uint32Array(indices.length * 2)
  for (let i = 0; i < indices.length; i++) {
    const t = i - (i % 3), v = indices[i]
    next[fill[v]++] = indices[t + ((i + 1) % 3)]
    next[fill[v]++] = indices[t + ((i + 2) % 3)]
  }
  const far = new Float32Array(n).fill(Infinity)
  const queue = new Queue()
  for (let v = 0; v < n; v++) {
    if (!fixed[v]) continue
    far[v] = 0
    queue.push(0, v)
  }
  while (queue.size > 0) {
    const v = queue.pop(), d = queue.top
    if (d > far[v]) continue
    for (let i = start[v]; i < start[v + 1]; i++) {
      const u = next[i]
      // Kept as the array keeps it, or a shorter way would seem found again.
      const to = Math.fround(d + Math.hypot(positions[u * 3] - positions[v * 3], positions[u * 3 + 1] - positions[v * 3 + 1], positions[u * 3 + 2] - positions[v * 3 + 2]))
      if (to >= far[u] || to >= reach) continue
      far[u] = to
      label[u] = label[v]
      queue.push(to, u)
    }
  }
  for (let v = 0; v < n; v++) {
    if (fixed[v] || far[v] >= reach) continue
    const x = 1 - far[v] / reach
    still[v] = x * x * (3 - 2 * x)
  }
  return { still, label }
}

/** The skin with each vertex held as firmly as `still` says by the joint its
 *  label's paint goes with: `column[label]`, counted in the skin's joints; −1
 *  for paint that goes with none any more. */
export function held(skin: Skin, { still, label }: Hold, column: ArrayLike<number>): Skin {
  const n = still.length
  const start = new Uint32Array(n + 1)
  const joint = new Uint8Array(skin.joint.length + n), weight = new Float32Array(joint.length)
  let used = 0
  for (let v = 0; v < n; v++) {
    const to = column[label[v]] ?? -1
    const f = to < 0 ? 0 : still[v]
    let slot = -1
    if (f > 0) {
      slot = used
      joint[used] = to
      weight[used++] = f
    }
    if (f < 1) for (let i = skin.start[v]; i < skin.start[v + 1]; i++) {
      const w = (1 - f) * skin.weight[i]
      if (slot >= 0 && skin.joint[i] === to) weight[slot] += w
      else {
        joint[used] = skin.joint[i]
        weight[used++] = w
      }
    }
    start[v + 1] = used
  }
  return { joints: skin.joints, start, joint: joint.slice(0, used), weight: weight.slice(0, used) }
}
