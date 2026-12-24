// SPDX-License-Identifier: AGPL-3.0-only
// The face a cut opens in a piece, as it lies in the cut's plane: the loops
// its outline makes there, in the plane's own two coordinates — what the
// connectors are placed on, a click inside a loop, and what Add to each face
// puts one in the middle of.
//
// A flat cut's face is the section of the piece by the plane: each triangle
// the plane crosses gives a stretch of the outline, between the places it
// crosses two of the triangle's edges, and stretches that meet at an edge's
// crossing are one loop. A ring's face is the ring itself, as it lies in the
// plane that fits it best.

import { orthoBasis } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { edgeKey } from './pieceMesh'

/** The face a cut opens: its plane and the loops of its outline in it. */
export interface CutFace {
  origin: Vec3
  /** From the − side of the cut to the + side. */
  normal: Vec3
  u: Vec3
  v: Vec3
  /** Each loop as x, y pairs in the plane, along u and v from the origin. */
  loops: Float64Array[]
}

export function planeBasis(normal: Vec3): { u: Vec3; v: Vec3 } {
  const [u, v] = orthoBasis(normal)
  return { u, v }
}

/** A place on the face, in the piece's coordinates. */
export function facePoint(face: CutFace, x: number, y: number): Vec3 {
  const { origin: o, u, v } = face
  return [o[0] + x * u[0] + y * v[0], o[1] + x * u[1] + y * v[1], o[2] + x * u[2] + y * v[2]]
}

/** A place in the piece's coordinates as it lies on the face's plane. */
export function onFace(face: CutFace, p: Vec3): [number, number] {
  const d: Vec3 = [p[0] - face.origin[0], p[1] - face.origin[1], p[2] - face.origin[2]]
  return [d[0] * face.u[0] + d[1] * face.u[1] + d[2] * face.u[2], d[0] * face.v[0] + d[1] * face.v[1] + d[2] * face.v[2]]
}

/** The section of a mesh by the plane through `origin` square to `normal`. */
export function planeFace(positions: Float32Array, indices: Uint32Array, origin: Vec3, normal: Vec3): CutFace {
  const len = Math.hypot(normal[0], normal[1], normal[2])
  const n: Vec3 = [normal[0] / len, normal[1] / len, normal[2] / len]
  const { u, v } = planeBasis(n)
  const vertexCount = positions.length / 3
  const s = new Float64Array(vertexCount)
  for (let i = 0; i < vertexCount; i++) {
    s[i] = (positions[i * 3] - origin[0]) * n[0] + (positions[i * 3 + 1] - origin[1]) * n[1] + (positions[i * 3 + 2] - origin[2]) * n[2]
  }
  // A vertex on the plane counts as above it, so every crossing is of an
  // edge with one end each side, and made once per edge.
  const above = (i: number) => s[i] >= 0
  const point = new Map<number, [number, number]>()
  const crossing = (a: number, b: number): number => {
    const key = edgeKey(a, b, vertexCount)
    if (!point.has(key)) {
      const t = s[a] / (s[a] - s[b])
      const x = positions[a * 3] + t * (positions[b * 3] - positions[a * 3]) - origin[0]
      const y = positions[a * 3 + 1] + t * (positions[b * 3 + 1] - positions[a * 3 + 1]) - origin[1]
      const z = positions[a * 3 + 2] + t * (positions[b * 3 + 2] - positions[a * 3 + 2]) - origin[2]
      point.set(key, [x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]])
    }
    return key
  }
  // Stretches of the outline, by the edge crossings they join.
  const links = new Map<number, number[]>()
  const link = (p: number, q: number) => {
    const lp = links.get(p)
    if (lp) lp.push(q)
    else links.set(p, [q])
    const lq = links.get(q)
    if (lq) lq.push(p)
    else links.set(q, [p])
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2]
    const ends: number[] = []
    if (above(a) !== above(b)) ends.push(crossing(a, b))
    if (above(b) !== above(c)) ends.push(crossing(b, c))
    if (above(c) !== above(a)) ends.push(crossing(c, a))
    if (ends.length === 2) link(ends[0], ends[1])
  }
  const loops: Float64Array[] = []
  const done = new Set<number>()
  for (const start of links.keys()) {
    if (done.has(start)) continue
    const loop: number[] = []
    let prev = -1
    let at = start
    for (;;) {
      done.add(at)
      const p = point.get(at)!
      loop.push(p[0], p[1])
      const next = (links.get(at) ?? []).find((q) => q !== prev && !done.has(q))
      if (next === undefined) break
      prev = at
      at = next
    }
    if (loop.length >= 6) loops.push(Float64Array.from(loop))
  }
  return { origin, normal: n, u, v, loops }
}

/** Whether a place on the plane is inside the face: inside an odd number of
 *  its loops, so a hole in it is outside. */
export function insideFace(face: CutFace, x: number, y: number): boolean {
  let inside = false
  for (const loop of face.loops) if (inLoop(loop, x, y)) inside = !inside
  return inside
}

function inLoop(loop: Float64Array, x: number, y: number): boolean {
  let inside = false
  const m = loop.length / 2
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = loop[i * 2], yi = loop[i * 2 + 1], xj = loop[j * 2], yj = loop[j * 2 + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** A loop's signed area and the middle of what it encloses. */
function loopMoments(loop: Float64Array): { area: number; cx: number; cy: number } {
  let a = 0, cx = 0, cy = 0
  const m = loop.length / 2
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    const xi = loop[i * 2], yi = loop[i * 2 + 1], xj = loop[j * 2], yj = loop[j * 2 + 1]
    const f = xi * yj - xj * yi
    a += f
    cx += (xi + xj) * f
    cy += (yi + yj) * f
  }
  a /= 2
  return a === 0 ? { area: 0, cx: loop[0], cy: loop[1] } : { area: a, cx: cx / (6 * a), cy: cy / (6 * a) }
}

/** One area of the face: an outer loop, less the holes in it. */
export interface FaceRegion {
  area: number
  /** A place well inside it: its middle when that is inside, else the
   *  middle of the widest stretch across it through its middle. */
  x: number
  y: number
  /** How far that place is from the outline — the largest connector it
   *  takes is twice this across. */
  room: number
}

/** The face's separate areas, largest first, each with a place well inside
 *  it for a connector. */
export function faceRegions(face: CutFace): FaceRegion[] {
  const moments = face.loops.map(loopMoments)
  const depth = face.loops.map((loop, i) =>
    face.loops.reduce((k, other, j) => (j !== i && inLoop(other, loop[0], loop[1]) ? k + 1 : k), 0),
  )
  const regions: FaceRegion[] = []
  face.loops.forEach((loop, i) => {
    if (depth[i] % 2 === 1) return
    // The holes straight inside this loop.
    let area = Math.abs(moments[i].area)
    let mx = moments[i].cx * area
    let my = moments[i].cy * area
    face.loops.forEach((hole, j) => {
      if (depth[j] !== depth[i] + 1 || !inLoop(loop, hole[0], hole[1])) return
      const h = Math.abs(moments[j].area)
      area -= h
      mx -= moments[j].cx * h
      my -= moments[j].cy * h
    })
    if (area <= 0) return
    let x = mx / area
    let y = my / area
    if (!insideFace(face, x, y)) {
      const across = widestAcross(face, y)
      if (!across) return
      x = across
    }
    regions.push({ area, x, y, room: distanceToOutline(face, x, y) })
  })
  return regions.sort((a, b) => b.area - a.area)
}

/** The middle of the widest stretch of the face along the line at height
 *  y, or null where the line misses it. */
function widestAcross(face: CutFace, y: number): number | null {
  const xs: number[] = []
  for (const loop of face.loops) {
    const m = loop.length / 2
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const yi = loop[i * 2 + 1], yj = loop[j * 2 + 1]
      if (yi > y !== yj > y) xs.push(loop[i * 2] + ((loop[j * 2] - loop[i * 2]) * (y - yi)) / (yj - yi))
    }
  }
  xs.sort((a, b) => a - b)
  let best: number | null = null
  let widest = 0
  for (let k = 0; k + 1 < xs.length; k += 2) {
    if (xs[k + 1] - xs[k] > widest) {
      widest = xs[k + 1] - xs[k]
      best = (xs[k] + xs[k + 1]) / 2
    }
  }
  return best
}

/** How far a place on the plane is from the face's outline. */
export function distanceToOutline(face: CutFace, x: number, y: number): number {
  let best = Infinity
  for (const loop of face.loops) {
    const m = loop.length / 2
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const ax = loop[j * 2], ay = loop[j * 2 + 1], bx = loop[i * 2], by = loop[i * 2 + 1]
      const dx = bx - ax, dy = by - ay
      const l2 = dx * dx + dy * dy
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy))
    }
  }
  return best
}

/** A ring's face: the ring as it lies in the plane given. */
export function ringFace(points: Float32Array, centre: Vec3, normal: Vec3): CutFace {
  const { u, v } = planeBasis(normal)
  const m = points.length / 3
  const loop = new Float64Array(m * 2)
  for (let i = 0; i < m; i++) {
    const x = points[i * 3] - centre[0], y = points[i * 3 + 1] - centre[1], z = points[i * 3 + 2] - centre[2]
    loop[i * 2] = x * u[0] + y * u[1] + z * u[2]
    loop[i * 2 + 1] = x * v[0] + y * v[1] + z * v[2]
  }
  return { origin: centre, normal, u, v, loops: [loop] }
}
