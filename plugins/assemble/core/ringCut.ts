// SPDX-License-Identifier: AGPL-3.0-only
// A piece cut along a ring drawn round it on its surface — an arm off at the
// shoulder, a tail at its root — where a flat cut through the whole model
// would go through the head as well.
//
// The ring runs from click to click along the mesh's own edges, by the
// shortest way over the surface, so the cut parts the triangles without
// cutting any: every triangle lies wholly on one side of it. The side each
// is on is found by walking the surface from the ring without crossing it;
// a ring that does not go all the way round reaches the far side, and says
// so. Both sides are then closed with the same surface spanning the ring —
// triangulated flat in the plane that fits the ring best, and lifted back
// onto the ring's own points — once facing each way, so the two pieces meet
// face to face exactly, as a peg and its hole need.

import { MessageError } from '../../../src/i18n'
import { orthoBasis, symmetricEigen3 } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { msg } from '../words'
import { compactMesh, edgeKey, fillLabels, surfaceArea, type PieceMesh } from './pieceMesh'

/** Each vertex's neighbours along the mesh's edges, packed. */
export interface EdgeGraph {
  offsets: Uint32Array
  to: Uint32Array
}

export function edgeGraph(indices: Uint32Array, vertexCount: number): EdgeGraph {
  const count = new Uint32Array(vertexCount + 1)
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      count[indices[t + k]]++
      count[indices[t + ((k + 1) % 3)]]++
    }
  }
  const offsets = new Uint32Array(vertexCount + 1)
  for (let v = 0; v < vertexCount; v++) offsets[v + 1] = offsets[v] + count[v]
  const fill = offsets.slice(0, vertexCount)
  const to = new Uint32Array(offsets[vertexCount])
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + ((k + 1) % 3)]
      to[fill[a]++] = b
      to[fill[b]++] = a
    }
  }
  // Each edge is listed once from each of its triangles: twice over, which
  // the search below takes in its stride.
  return { offsets, to }
}

/** The shortest way along the mesh's edges from one vertex to another, both
 *  ends included — or null where none joins them. */
export function edgePath(positions: Float32Array, graph: EdgeGraph, from: number, to: number): number[] | null {
  if (from === to) return [from]
  const n = graph.offsets.length - 1
  const dist = new Float64Array(n).fill(Infinity)
  const prev = new Int32Array(n).fill(-1)
  // A binary heap of (distance, vertex), stale entries skipped as popped.
  let heapD = new Float64Array(1024)
  let heapV = new Int32Array(1024)
  let size = 0
  const push = (d: number, v: number) => {
    if (size === heapD.length) {
      const d2 = new Float64Array(size * 2)
      d2.set(heapD)
      heapD = d2
      const v2 = new Int32Array(size * 2)
      v2.set(heapV)
      heapV = v2
    }
    let i = size++
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapD[p] <= d) break
      heapD[i] = heapD[p]
      heapV[i] = heapV[p]
      i = p
    }
    heapD[i] = d
    heapV[i] = v
  }
  const pop = (): number => {
    const v = heapV[0]
    const d = heapD[--size]
    const w = heapV[size]
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= size) break
      if (c + 1 < size && heapD[c + 1] < heapD[c]) c++
      if (heapD[c] >= d) break
      heapD[i] = heapD[c]
      heapV[i] = heapV[c]
      i = c
    }
    heapD[i] = d
    heapV[i] = w
    return v
  }
  dist[from] = 0
  push(0, from)
  const tx = positions[to * 3], ty = positions[to * 3 + 1], tz = positions[to * 3 + 2]
  while (size > 0) {
    const d0 = heapD[0]
    const v = pop()
    if (v === to) break
    // A* by the straight line to the end: never longer than the way over
    // the surface, so the way found is still the shortest.
    const hv = Math.hypot(positions[v * 3] - tx, positions[v * 3 + 1] - ty, positions[v * 3 + 2] - tz)
    if (d0 > dist[v] + hv + 1e-12) continue
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2]
    for (let h = graph.offsets[v]; h < graph.offsets[v + 1]; h++) {
      const w = graph.to[h]
      const d = dist[v] + Math.hypot(positions[w * 3] - x, positions[w * 3 + 1] - y, positions[w * 3 + 2] - z)
      if (d >= dist[w]) continue
      dist[w] = d
      prev[w] = v
      push(d + Math.hypot(positions[w * 3] - tx, positions[w * 3 + 1] - ty, positions[w * 3 + 2] - tz), w)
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

/** The ring through the stops, in order and back to the first: each stop
 *  joined to the next by the shortest way. Null when two stops are not
 *  joined at all — on pieces apart. */
export function ringThrough(positions: Float32Array, graph: EdgeGraph, stops: readonly number[]): number[] | null {
  if (stops.length < 3) return null
  const ring: number[] = []
  for (let i = 0; i < stops.length; i++) {
    const path = edgePath(positions, graph, stops[i], stops[(i + 1) % stops.length])
    if (!path) return null
    // Each leg's last vertex is the next leg's first.
    for (let k = 0; k + 1 < path.length; k++) ring.push(path[k])
  }
  return ring
}

/** The stretch of the ring from one stop to the next, for drawing a ring
 *  not yet closed. */
export function openPath(positions: Float32Array, graph: EdgeGraph, stops: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 0; i + 1 < stops.length; i++) {
    const path = edgePath(positions, graph, stops[i], stops[i + 1])
    if (!path) continue
    for (let k = i === 0 ? 0 : 1; k < path.length; k++) out.push(path[k])
  }
  if (stops.length === 1) out.push(stops[0])
  return out
}

/** The surface closing a ring: triangles over the ring's own points, by
 *  their place in it, each walking the ring's edges the way the ring runs. */
export interface RingCap {
  triangles: number[]
  /** The plane that fits the ring: its middle, and the way the ring winds
   *  round it by the right hand. */
  centre: Vec3
  normal: Vec3
}

/** The ring's points as they lie in its plane, and the plane. */
function ringPlane(positions: Float32Array, ring: readonly number[]) {
  const m = ring.length
  let cx = 0, cy = 0, cz = 0
  for (const v of ring) {
    cx += positions[v * 3]
    cy += positions[v * 3 + 1]
    cz += positions[v * 3 + 2]
  }
  cx /= m
  cy /= m
  cz /= m
  const cov = new Float64Array(9)
  for (const v of ring) {
    const d = [positions[v * 3] - cx, positions[v * 3 + 1] - cy, positions[v * 3 + 2] - cz]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i * 3 + j] += d[i] * d[j]
  }
  let normal = symmetricEigen3(cov).vectors[0]
  const [u, w] = orthoBasis(normal)
  const xs = new Float64Array(m)
  const ys = new Float64Array(m)
  ring.forEach((v, i) => {
    const dx = positions[v * 3] - cx, dy = positions[v * 3 + 1] - cy, dz = positions[v * 3 + 2] - cz
    xs[i] = dx * u[0] + dy * u[1] + dz * u[2]
    ys[i] = dx * w[0] + dy * w[1] + dz * w[2]
  })
  // The normal the ring winds round anticlockwise.
  let area = 0
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    area += xs[i] * ys[j] - xs[j] * ys[i]
  }
  if (area < 0) normal = [-normal[0], -normal[1], -normal[2]]
  return { centre: [cx, cy, cz] as Vec3, normal, xs, ys, ccw: area >= 0 }
}

export function ringCap(positions: Float32Array, ring: readonly number[]): RingCap {
  const { centre, normal, xs, ys, ccw } = ringPlane(positions, ring)
  const m = ring.length
  // Clipped anticlockwise in the plane: the ring's order, or its reverse.
  const order = Array.from({ length: m }, (_, i) => (ccw ? i : m - 1 - i))
  const tris = earClip(order.map((i) => xs[i]), order.map((i) => ys[i]))
  const triangles: number[] = []
  for (let k = 0; k < tris.length; k += 3) {
    const a = order[tris[k]], b = order[tris[k + 1]], c = order[tris[k + 2]]
    // Anticlockwise in the plane is the way the ring runs when it runs
    // anticlockwise; else every triangle turned over.
    if (ccw) triangles.push(a, b, c)
    else triangles.push(a, c, b)
  }
  return { triangles, centre, normal }
}

/**
 * A simple polygon, anticlockwise, cut into triangles by clipping its ears:
 * a corner whose triangle turns the right way and holds no other corner. A
 * ring drawn over a dense mesh has a corner every fraction of a millimetre,
 * so this is the quadratic clipper's easy case. Where no ear is left — the
 * ring crosses itself as seen in its plane — the sharpest corner goes
 * anyway, so it still closes.
 */
export function earClip(xs: readonly number[], ys: readonly number[]): number[] {
  const n = xs.length
  const next = Int32Array.from({ length: n }, (_, i) => (i + 1) % n)
  const prev = Int32Array.from({ length: n }, (_, i) => (i + n - 1) % n)
  const out: number[] = []
  const cross = (a: number, b: number, c: number) => (xs[b] - xs[a]) * (ys[c] - ys[a]) - (ys[b] - ys[a]) * (xs[c] - xs[a])
  const inside = (p: number, a: number, b: number, c: number) =>
    cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0
  const isEar = (b: number): boolean => {
    const a = prev[b], c = next[b]
    if (cross(a, b, c) <= 0) return false
    for (let p = next[c]; p !== a; p = next[p]) {
      // A corner at the same place as one of the ear's is no obstacle.
      if ((xs[p] === xs[a] && ys[p] === ys[a]) || (xs[p] === xs[b] && ys[p] === ys[b]) || (xs[p] === xs[c] && ys[p] === ys[c])) continue
      if (inside(p, a, b, c)) return false
    }
    return true
  }
  let left = n
  let at = 0
  let misses = 0
  while (left > 3) {
    if (isEar(at)) {
      out.push(prev[at], at, next[at])
      next[prev[at]] = next[at]
      prev[next[at]] = prev[at]
      at = next[at]
      left--
      misses = 0
      continue
    }
    at = next[at]
    if (++misses < left) continue
    // No ear all the way round: take the corner that turns most the right way.
    let best = at
    let bestTurn = -Infinity
    let p = at
    for (let k = 0; k < left; k++, p = next[p]) {
      const turn = cross(prev[p], p, next[p])
      if (turn > bestTurn) {
        bestTurn = turn
        best = p
      }
    }
    out.push(prev[best], best, next[best])
    next[prev[best]] = next[best]
    prev[next[best]] = prev[best]
    at = next[best]
    left--
    misses = 0
  }
  out.push(prev[at], at, next[at])
  return out
}

export interface RingSplit {
  /** The side the ring's edges are walked forward on, and the other —
   *  each closed with the ring's cap. */
  forward: PieceMesh
  backward: PieceMesh
  /** The area of each side's own surface, the cap left out: which is the
   *  piece cut off, and which the rest. */
  forwardArea: number
  backwardArea: number
  /** The cap, in the piece's coordinates, and the plane it lies nearest. */
  cap: RingCap
  capPositions: Float32Array
}

/**
 * Cut `mesh` along `ring`: a closed path of its vertices, each step along an
 * edge of it. Pieces of the mesh the ring does not touch — a separate shell
 * — go with the larger side. The cap takes `capLabel`'s colour, or with
 * 'around' the colour of the surface round it. Throws, in words, when the
 * ring crosses itself or does not part the surface in two.
 */
export function splitByRing(mesh: PieceMesh, ring: readonly number[], capLabel: number | 'around' = 'around'): RingSplit {
  const vertexCount = mesh.positions.length / 3
  if (ring.length < 3) throw new MessageError(msg('assemble.ring.error.short'))
  if (new Set(ring).size !== ring.length) throw new MessageError(msg('assemble.ring.error.crosses'))
  const idx = mesh.indices
  const n = idx.length / 3

  // The ring's edges, and which way each is walked.
  const ringEdge = new Map<number, number>()
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    ringEdge.set(edgeKey(a, b, vertexCount), a)
  }
  // Each triangle's neighbour across each edge, and its side: +1 where it
  // walks a ring edge forward, −1 backward.
  const edges = new Map<number, number>()
  const other = new Int32Array(n * 3).fill(-1)
  const side = new Int8Array(n)
  // How many triangles walk each ring edge forward, and backward.
  const walked = new Map<number, number>()
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const a = idx[t * 3 + k], b = idx[t * 3 + ((k + 1) % 3)]
      const key = edgeKey(a, b, vertexCount)
      const from = ringEdge.get(key)
      if (from !== undefined) {
        const s = from === a ? 1 : -1
        if (side[t] !== 0 && side[t] !== s) throw new MessageError(msg('assemble.ring.error.crosses'))
        side[t] = s
        walked.set(key, (walked.get(key) ?? 0) + (s > 0 ? 1 : 1000))
        continue
      }
      const seen = edges.get(key)
      if (seen === undefined) edges.set(key, t * 3 + k)
      else {
        other[t * 3 + k] = Math.floor(seen / 3)
        other[seen] = t
      }
    }
  }
  // Every ring edge an edge of the mesh, with one triangle each way.
  for (const key of ringEdge.keys()) {
    if (walked.get(key) !== 1001) throw new MessageError(msg('assemble.ring.error.notEdges'))
  }

  // Walk each side out from the ring without crossing it.
  const queue = new Int32Array(n)
  let tail = 0
  for (let t = 0; t < n; t++) if (side[t] !== 0) queue[tail++] = t
  for (let head = 0; head < tail; head++) {
    const t = queue[head]
    for (let k = 0; k < 3; k++) {
      const u = other[t * 3 + k]
      if (u < 0) continue
      if (side[u] === 0) {
        side[u] = side[t]
        queue[tail++] = u
      } else if (side[u] !== side[t]) {
        throw new MessageError(msg('assemble.ring.error.notAround'))
      }
    }
  }

  const forwardArea = sideArea(mesh.positions, idx, side, 1)
  const backwardArea = sideArea(mesh.positions, idx, side, -1)
  // A shell the ring never touched stays with the larger side.
  const looseTo = forwardArea >= backwardArea ? 1 : -1
  for (let t = 0; t < n; t++) if (side[t] === 0) side[t] = looseTo

  const cap = ringCap(mesh.positions, ring)
  const capPositions = new Float32Array(ring.length * 3)
  ring.forEach((v, i) => capPositions.set(mesh.positions.subarray(v * 3, v * 3 + 3), i * 3))
  // The forward side walks the ring's edges forward, so its cap walks them
  // back; the backward side's walks them as the ring runs.
  const half = (which: 1 | -1): PieceMesh => {
    const tris: number[] = []
    const known: number[] = []
    for (let t = 0; t < n; t++) {
      if (side[t] !== which) continue
      tris.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2])
      if (mesh.labels) known.push(mesh.labels[t])
    }
    for (let k = 0; k < cap.triangles.length; k += 3) {
      const a = ring[cap.triangles[k]], b = ring[cap.triangles[k + 1]], c = ring[cap.triangles[k + 2]]
      if (which > 0) tris.push(a, c, b)
      else tris.push(a, b, c)
      if (mesh.labels) known.push(capLabel === 'around' ? -1 : capLabel)
    }
    const piece = compactMesh(mesh.positions, tris, null)
    if (mesh.labels) piece.labels = fillLabels(piece.indices, piece.positions.length / 3, Int16Array.from(known))
    return piece
  }
  return { forward: half(1), backward: half(-1), forwardArea, backwardArea, cap, capPositions }
}

/** The area of the triangles on one side of the ring. */
function sideArea(positions: Float32Array, idx: Uint32Array, side: Int8Array, which: 1 | -1): number {
  const tris: number[] = []
  for (let t = 0; t < side.length; t++) if (side[t] === which) tris.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2])
  return surfaceArea(positions, tris)
}
