// SPDX-License-Identifier: AGPL-3.0-only
// A ring closed by itself from points on the front of a limb: the way from
// the last point back to the first the other way round — round the back of
// the arm — as Colourise closes a wall.
//
// The shortest way back is along what is drawn, or beside it, so that has to
// be shut off. Halfway between the two ends, square to the line between
// them, stands a plane that any way back must cross: either on the front,
// beside the stretch drawn, or behind. The front is told from the back by
// depth, from the drawn stretch inward to the middle of the limb there —
// its middle found from how the stretch bends, or from how thick the piece
// is under it, whichever is nearer. No way may cross in front of that.
//
// Of the ways left the shortest is taken, a step dearer the further it lies
// from the plane the ring is drawn in, so the ring stays level where a limb
// thins, and cheaper along a groove, where parts of a model meet.

import { cross, dot, normalizeOrZ as normalize, symmetricEigen3 } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { Queue } from '../../../src/paint/spread'
import { edgeNeighbours } from '../../../src/paint/trianglePaint'
import { surfaceArea } from './pieceMesh'
import type { EdgeGraph } from './ringCut'

/** How much cheaper a step is along a groove, for each seam's fold: as a
 *  wall's in Colourise (src/paint/seams.ts). */
const GROOVE = 10
/** How much dearer a step is for each limb's half thickness it lies off the
 *  ring's plane. */
const LEVEL = 2
/** A stretch bulging more than this share of half its ends' distance goes
 *  most of the way to half round, and the bulge says which way is out and
 *  how the ring lies. Less, and the surface under it says so: the bulge may
 *  be no more than the steps of the mesh's edges. */
const WIDE = 0.75
/** A ring that cuts off no more surface than this many flat discs as far
 *  round is round a patch of the surface, not a limb (cutOff). */
const PATCH = 1.5

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const along = (a: Vec3, d: Vec3, s: number): Vec3 => [a[0] + d[0] * s, a[1] + d[1] * s, a[2] + d[2] * s]

/** Where the way back may not cross, and the plane it keeps to. */
interface Front {
  /** The middle between the stretch's ends, and the direction from one to
   *  the other: the plane every way back crosses. */
  mid: Vec3
  across: Vec3
  /** Out of the limb at the stretch, and how far out from `mid` the middle
   *  of the limb lies: further out than that is the front. */
  out: Vec3
  middle: number
  /** The way the limb runs: square to the ring. */
  axis: Vec3
  /** Half the limb's thickness. */
  half: number
  /** The step of the stretch furthest out, where it crosses that plane. */
  top: [number, number]
}

const edgeOf = (a: number, b: number, vertices: number): number => Math.min(a, b) * vertices + Math.max(a, b)

function frontOf(positions: Float32Array, indices: Uint32Array, drawn: readonly number[]): Front | null {
  const at = (v: number): Vec3 => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
  const a = at(drawn[0])
  const b = at(drawn[drawn.length - 1])
  const chord = sub(b, a)
  const h = Math.hypot(...chord) / 2
  if (!(h > 0)) return null
  const across = normalize(chord)
  const mid = along(a, across, h)
  // The drawn point furthest from the line between the ends, of those next
  // to the plane between them.
  let top: Vec3 | null = null
  let step: [number, number] = [0, 0]
  let bulge = 0
  for (let i = 0; i + 1 < drawn.length; i++) {
    const p = at(drawn[i])
    const q = at(drawn[i + 1])
    const dp = dot(sub(p, mid), across)
    const dq = dot(sub(q, mid), across)
    if (dp > 0 === dq > 0) continue
    const m = along(p, sub(q, p), dp / (dp - dq))
    const far = Math.hypot(...sub(m, mid))
    if (!top || far > bulge) {
      top = m
      step = [drawn[i], drawn[i + 1]]
      bulge = far
    }
  }
  if (!top) return null
  // The surface's own way out along the stretch.
  const on = new Set(drawn)
  const face: Vec3 = [0, 0, 0]
  for (let t = 0; t < indices.length; t += 3) {
    if (!on.has(indices[t]) && !on.has(indices[t + 1]) && !on.has(indices[t + 2])) continue
    const p = at(indices[t])
    const n = cross(sub(at(indices[t + 1]), p), sub(at(indices[t + 2]), p))
    for (let k = 0; k < 3; k++) face[k] += n[k]
  }
  const wide = bulge > WIDE * h
  const raw = wide ? sub(top, mid) : face
  const level = along(raw, across, -dot(raw, across))
  if (!(Math.hypot(...level) > 1e-12)) return null
  const out = normalize(level)
  const height = dot(sub(top, mid), out)

  // The middle of the limb under the stretch: of the circle through its
  // ends and its top, or halfway to the piece's far side.
  const round = height > 0 ? (h * h + height * height) / (2 * height) : Infinity
  const inward: Vec3 = [-out[0], -out[1], -out[2]]
  const past = Math.max(height, 0) + 1e-3 * h
  let through = Infinity
  for (let t = 0; t < indices.length; t += 3) {
    const p = at(indices[t])
    const e1 = sub(at(indices[t + 1]), p)
    const e2 = sub(at(indices[t + 2]), p)
    const s = cross(inward, e2)
    const det = dot(e1, s)
    // Only the way out of the piece: the triangle faces along the ray.
    if (!(det < 0)) continue
    const o = sub(top, p)
    const u = dot(o, s) / det
    if (u < 0 || u > 1) continue
    const q = cross(o, e1)
    const v = dot(inward, q) / det
    if (v < 0 || u + v > 1) continue
    const d = dot(e2, q) / det
    if (d > past && d < through) through = d
  }
  const half = Math.min(round, through / 2)
  if (!Number.isFinite(half)) return null

  // The ring's plane: the one the stretch lies in, or for a short one that
  // through its ends and into the limb.
  let axis = cross(across, out)
  if (wide) {
    const c: Vec3 = [0, 0, 0]
    for (const v of drawn) for (let k = 0; k < 3; k++) c[k] += positions[v * 3 + k] / drawn.length
    const cov = new Float64Array(9)
    for (const v of drawn) {
      const d = sub(at(v), c)
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i * 3 + j] += d[i] * d[j]
    }
    axis = symmetricEigen3(cov).vectors[0]
  }
  return { mid, across, out, middle: height - half, axis, half, top: step }
}

/** The steps across the front of the piece, told by its surface rather than
 *  by depth: a limb that slopes away from the stretch has its front deeper
 *  further along, past the middle found under the stretch. The line in which
 *  the plane between the ends cuts the surface is followed from the stretch
 *  both ways along the limb; up to the furthest it gets each way it runs on
 *  the stretch's side, and past that on the other. */
function frontLine(positions: Float32Array, indices: Uint32Array, front: Front): Set<number> {
  const vertices = positions.length / 3
  const nb = neighbours(indices, vertices)
  const { mid, across, axis } = front
  const over = (v: number) => (positions[v * 3] - mid[0]) * across[0] + (positions[v * 3 + 1] - mid[1]) * across[1] + (positions[v * 3 + 2] - mid[2]) * across[2] > 0
  const reach = (v: number) => positions[v * 3] * axis[0] + positions[v * 3 + 1] * axis[1] + positions[v * 3 + 2] * axis[2]
  const key = edgeOf(front.top[0], front.top[1], vertices)
  // From the stretch's own step out over the triangle on one side of it,
  // from crossed edge to crossed edge, till back at it or at an open edge.
  const follow = (side: number): { edges: number[]; at: number[]; round: boolean } => {
    const edges = [key]
    const at = [(reach(front.top[0]) + reach(front.top[1])) / 2]
    let t = side
    let came = key
    for (let guard = 0; t >= 0 && guard < indices.length; guard++) {
      let next = -1
      for (let e = 0; e < 3; e++) {
        const a = indices[t * 3 + e]
        const b = indices[t * 3 + ((e + 1) % 3)]
        const k = edgeOf(a, b, vertices)
        if (k === came || over(a) === over(b)) continue
        if (k === key) return { edges, at, round: true }
        edges.push(k)
        at.push((reach(a) + reach(b)) / 2)
        came = k
        next = nb[t * 3 + e]
        break
      }
      t = next
    }
    return { edges, at, round: false }
  }
  const sides: number[] = []
  for (let i = 0; i < indices.length && sides.length < 2; i++) {
    const t = Math.floor(i / 3)
    if (edgeOf(indices[i], indices[t * 3 + ((i + 1) % 3)], vertices) === key) sides.push(t)
  }
  const shut = new Set<number>([key])
  const furthest = (at: number[], way: 1 | -1) => at.reduce((best, v, i) => (v * way > at[best] * way ? i : best), 0)
  for (const side of sides) {
    const { edges, at, round } = follow(side)
    const low = furthest(at, -1)
    const high = furthest(at, 1)
    if (round) {
      // One line all the way: the part of it between its two far ends that
      // the stretch is on.
      const [i, j] = low < high ? [low, high] : [high, low]
      edges.forEach((k, m) => (m <= i || m >= j) && shut.add(k))
      return shut
    }
    // Cut short at an open edge: up to the furthest it got.
    const end = at[high] - at[0] > at[0] - at[low] ? high : low
    for (let m = 0; m <= end; m++) shut.add(edges[m])
  }
  return shut
}

/** The cheapest way back along the mesh's edges, by Dijkstra, from the last
 *  of `drawn` to the first: not across the front — by depth, or over the
 *  steps of `line` when given. */
function wayBack(positions: Float32Array, graph: EdgeGraph, drawn: readonly number[], fold: Float32Array | null, front: Front | null, line: Set<number> | null, keepOff: boolean): number[] | null {
  const n = graph.offsets.length - 1
  const from = drawn[drawn.length - 1]
  const to = drawn[0]
  const shut = new Uint8Array(n)
  if (keepOff) for (const v of drawn) shut[v] = 1
  shut[to] = 0
  // How far each vertex lies across the plane between the ends, out of the
  // limb, and off the ring's plane.
  const off = (v: number, o: Vec3, d: Vec3) => (positions[v * 3] - o[0]) * d[0] + (positions[v * 3 + 1] - o[1]) * d[1] + (positions[v * 3 + 2] - o[2]) * d[2]
  const dist = new Float64Array(n).fill(Infinity)
  const prev = new Int32Array(n).fill(-1)
  const queue = new Queue()
  dist[from] = 0
  queue.push(0, from)
  while (queue.size > 0) {
    const v = queue.pop()
    if (queue.top > dist[v]) continue
    if (v === to) break
    const sv = front ? off(v, front.mid, front.across) : 0
    for (let i = graph.offsets[v]; i < graph.offsets[v + 1]; i++) {
      const w = graph.to[i]
      // Straight from end to end is no way round.
      if (shut[w] || (keepOff && v === from && w === to && drawn.length === 2)) continue
      let dear = 1
      if (front) {
        const sw = off(w, front.mid, front.across)
        if (sv > 0 !== sw > 0) {
          if (line) {
            if (line.has(edgeOf(v, w, n))) continue
          } else {
            const ov = off(v, front.mid, front.out)
            const ow = off(w, front.mid, front.out)
            if (ov + ((ow - ov) * sv) / (sv - sw) > front.middle) continue
          }
        }
        dear += (LEVEL * Math.abs(off(w, front.mid, front.axis))) / front.half
      }
      if (fold) dear /= 1 + (GROOVE * (fold[v] + fold[w])) / 2
      const step = Math.hypot(positions[w * 3] - positions[v * 3], positions[w * 3 + 1] - positions[v * 3 + 1], positions[w * 3 + 2] - positions[v * 3 + 2])
      const d = dist[v] + step * dear
      if (d >= dist[w]) continue
      dist[w] = d
      prev[w] = v
      queue.push(d, w)
    }
  }
  if (prev[to] < 0) return null
  const path = [to]
  for (let v = to; v !== from; ) {
    v = prev[v]
    path.push(v)
  }
  return path.reverse()
}

/** The way from the end of `drawn` — vertices joined by the mesh's edges —
 *  back to its start round the other side, both ends included; null when
 *  the two are not joined. `fold` is how far the surface folds inward at
 *  each vertex, a seam 1, for the way to keep to the grooves. A way that
 *  leaves the surface in one — through a hole in it — or cuts off no more
 *  than a patch of it is passed over for the next: level without the grooves,
 *  then with the front told by its surface, then the shortest that does not
 *  cross what is drawn. Where none does better, the roundest:
 *  at a hollow end — a trouser leg's hem — the others slip through the wall
 *  and back, and one that goes round may meet a tunnel in the surface, which
 *  the cut can take (cutSolid.ts). */
export function closeRound(positions: Float32Array, indices: Uint32Array, graph: EdgeGraph, drawn: readonly number[], fold: Float32Array | null = null): number[] | null {
  if (drawn.length < 2 || drawn[0] === drawn[drawn.length - 1]) return null
  const front = frontOf(positions, indices, drawn)
  let best: number[] | null = null
  let most = -1
  // Made as they are come to: most often the first does.
  const ways: (() => number[] | null)[] = []
  if (front) {
    let kept: Set<number> | null = null
    const line = () => (kept ??= frontLine(positions, indices, front))
    ways.push(() => wayBack(positions, graph, drawn, fold, front, null, true))
    if (fold) ways.push(() => wayBack(positions, graph, drawn, null, front, null, true))
    ways.push(() => wayBack(positions, graph, drawn, fold, front, line(), true))
    if (fold) ways.push(() => wayBack(positions, graph, drawn, null, front, line(), true))
  }
  ways.push(() => wayBack(positions, graph, drawn, fold, null, null, true))
  ways.push(() => wayBack(positions, graph, drawn, null, null, null, false))
  for (const way of ways) {
    const back = way()
    if (!back) continue
    const ring = [...drawn, ...back.slice(1, -1)]
    if (cutOff(positions, indices, ring) > PATCH) return back
    const round = roundness(positions, ring)
    if (round > most) {
      most = round
      best = back
    }
  }
  return best
}

/** The area a ring goes round, seen from where it is largest, against its
 *  length squared: most for a circle, next to nothing for a way there and
 *  back. */
function roundness(positions: Float32Array, ring: readonly number[]): number {
  const o = ring[0] * 3
  const sum: Vec3 = [0, 0, 0]
  let length = 0
  ring.forEach((v, i) => {
    const w = ring[(i + 1) % ring.length]
    length += Math.hypot(positions[w * 3] - positions[v * 3], positions[w * 3 + 1] - positions[v * 3 + 1], positions[w * 3 + 2] - positions[v * 3 + 2])
  })
  const from = (v: number): Vec3 => [positions[v * 3] - positions[o], positions[v * 3 + 1] - positions[o + 1], positions[v * 3 + 2] - positions[o + 2]]
  for (let i = 1; i + 1 < ring.length; i++) {
    const c = cross(from(ring[i]), from(ring[i + 1]))
    for (let k = 0; k < 3; k++) sum[k] += c[k] / 2
  }
  return Math.hypot(...sum) / (length * length)
}

const neighboursOf = new WeakMap<Uint32Array, Int32Array>()

/** The triangle across each edge of each triangle, kept for the next ring. */
function neighbours(indices: Uint32Array, vertices: number): Int32Array {
  let nb = neighboursOf.get(indices)
  if (!nb) neighboursOf.set(indices, (nb = edgeNeighbours(indices, vertices)))
  return nb
}

/** How much the ring cuts off: the surface of the smaller side of it, as a
 *  multiple of a flat disc's as far round — about 1 or less for a patch of
 *  the surface, more the further a limb reaches past the ring. 0 when the
 *  ring does not part the surface. */
function cutOff(positions: Float32Array, indices: Uint32Array, ring: readonly number[]): number {
  if (ring.length < 3) return 0
  const nb = neighbours(indices, positions.length / 3)
  const next = new Map<number, number>()
  let length = 0
  ring.forEach((v, i) => {
    const w = ring[(i + 1) % ring.length]
    next.set(v, w)
    length += Math.hypot(positions[w * 3] - positions[v * 3], positions[w * 3 + 1] - positions[v * 3 + 1], positions[w * 3 + 2] - positions[v * 3 + 2])
  })
  if (next.size !== ring.length) return 0
  // Out from the triangles walking the ring's edges forward: one walking
  // any of them backward is on the other side.
  const seen = new Uint8Array(indices.length / 3)
  const list: number[] = []
  for (let i = 0; i < indices.length; i++) {
    const t = Math.floor(i / 3)
    if (!seen[t] && next.get(indices[i]) === indices[t * 3 + ((i + 1) % 3)]) {
      seen[t] = 1
      list.push(t)
    }
  }
  for (let i = 0; i < list.length; i++) {
    const t = list[i]
    for (let e = 0; e < 3; e++) {
      const a = indices[t * 3 + e]
      const b = indices[t * 3 + ((e + 1) % 3)]
      if (next.get(b) === a) return 0
      if (next.get(a) === b) continue
      const u = nb[t * 3 + e]
      if (u < 0 || seen[u]) continue
      seen[u] = 1
      list.push(u)
    }
  }
  if (list.length === 0) return 0
  const side = surfaceArea(positions, list.flatMap((t) => [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]]))
  return (Math.min(side, surfaceArea(positions, indices) - side) * 4 * Math.PI) / (length * length)
}

/** Each vertex's fold: the mean of its triangles'. */
export function vertexFolds(indices: Uint32Array, vertexCount: number, folds: Float32Array): Float32Array {
  const sum = new Float32Array(vertexCount)
  const count = new Uint32Array(vertexCount)
  for (let i = 0; i < indices.length; i++) {
    sum[indices[i]] += folds[Math.floor(i / 3)]
    count[indices[i]]++
  }
  for (let v = 0; v < vertexCount; v++) if (count[v] > 0) sum[v] /= count[v]
  return sum
}
