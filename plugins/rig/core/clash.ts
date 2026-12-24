// SPDX-License-Identifier: AGPL-3.0-only
// Where a pose runs the surface into itself: a forearm folded into the upper
// arm, a hand pushed through the belly. Triangles that cut through each other
// posed and did not before; two that follow the same joint alone have not
// moved against each other, and are passed over, which is most of them.

/** Enough to show where, and to say that there are many. */
const MOST = 400

export interface Clashes {
  /** A corner of each triangle found, xyz. */
  points: Float32Array
  /** The whole surface was looked over in the time given, or enough found. */
  done: boolean
}

export function findClashes(rest: Float32Array, posed: Float32Array, indices: Uint32Array, alone: Int16Array, budgetMs = 6000): Clashes {
  const n = indices.length / 3
  const until = Date.now() + budgetMs
  const box = new Float32Array(n * 6)
  const with1 = new Int16Array(n)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  let across = 0
  for (let t = 0; t < n; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    with1[t] = alone[a] === alone[b] && alone[b] === alone[c] ? alone[a] : -1
    for (let k = 0; k < 3; k++) {
      const x = posed[a * 3 + k], y = posed[b * 3 + k], z = posed[c * 3 + k]
      const l = Math.min(x, y, z), h = Math.max(x, y, z)
      box[t * 6 + k] = l
      box[t * 6 + 3 + k] = h
      if (l < lo[k]) lo[k] = l
      if (h > hi[k]) hi[k] = h
      across += h - l
    }
  }
  const found: number[] = []
  if (n === 0) return { points: new Float32Array(0), done: true }
  // A grid of cells about two triangles wide, kept in a table by their hash.
  const cell = Math.max((2 * across) / (3 * n), Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 400, 1e-9)
  const mask = (1 << Math.ceil(Math.log2(n * 2 + 1))) - 1
  const each = (t: number, visit: (slot: number) => void) => {
    const o = t * 6
    const x1 = Math.floor((box[o + 3] - lo[0]) / cell), y1 = Math.floor((box[o + 4] - lo[1]) / cell), z1 = Math.floor((box[o + 5] - lo[2]) / cell)
    for (let z = Math.floor((box[o + 2] - lo[2]) / cell); z <= z1; z++) for (let y = Math.floor((box[o + 1] - lo[1]) / cell); y <= y1; y++) for (let x = Math.floor((box[o] - lo[0]) / cell); x <= x1; x++) {
      visit((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask)
    }
  }
  const start = new Uint32Array(mask + 2)
  for (let t = 0; t < n; t++) each(t, (s) => start[s + 1]++)
  for (let s = 0; s <= mask; s++) start[s + 1] += start[s]
  const fill = start.slice(), list = new Uint32Array(start[mask + 1])
  for (let t = 0; t < n; t++) each(t, (s) => (list[fill[s]++] = t))

  const seen = new Int32Array(n).fill(-1)
  let done = true
  for (let t = 0; t < n && found.length < MOST; t++) {
    if ((t & 1023) === 0 && Date.now() > until) {
      done = false
      break
    }
    let hit = false
    each(t, (s) => {
      for (let i = start[s]; i < start[s + 1] && !hit; i++) {
        const u = list[i]
        if (u <= t || seen[u] === t) continue
        seen[u] = t
        if (with1[t] >= 0 && with1[t] === with1[u]) continue
        const p = t * 6, q = u * 6
        if (box[p] > box[q + 3] || box[q] > box[p + 3] || box[p + 1] > box[q + 4] || box[q + 1] > box[p + 4] || box[p + 2] > box[q + 5] || box[q + 2] > box[p + 5]) continue
        if (touching(indices, t, u)) continue
        if (cutThrough(posed, indices, t, u) && !cutThrough(rest, indices, t, u)) hit = true
      }
    })
    if (hit) found.push(indices[t * 3])
  }
  return { points: Float32Array.from(found.flatMap((v) => [posed[v * 3], posed[v * 3 + 1], posed[v * 3 + 2]])), done }
}

const touching = (indices: Uint32Array, t: number, u: number): boolean => {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (indices[t * 3 + i] === indices[u * 3 + j]) return true
  return false
}

/** Whether an edge of one triangle goes through the other. */
export const cutThrough = (p: Float32Array, indices: Uint32Array, t: number, u: number): boolean => edgeThrough(p, indices, t, u) || edgeThrough(p, indices, u, t)

/** A graze along an edge or at a corner is no cut. */
const EDGE = 1e-4

function edgeThrough(p: Float32Array, indices: Uint32Array, t: number, u: number): boolean {
  const a = indices[u * 3] * 3, b = indices[u * 3 + 1] * 3, c = indices[u * 3 + 2] * 3
  const ax = p[a], ay = p[a + 1], az = p[a + 2]
  const ex = p[b] - ax, ey = p[b + 1] - ay, ez = p[b + 2] - az
  const fx = p[c] - ax, fy = p[c + 1] - ay, fz = p[c + 2] - az
  for (let k = 0; k < 3; k++) {
    const s = indices[t * 3 + k] * 3, e = indices[t * 3 + ((k + 1) % 3)] * 3
    const dx = p[e] - p[s], dy = p[e + 1] - p[s + 1], dz = p[e + 2] - p[s + 2]
    const hx = dy * fz - dz * fy, hy = dz * fx - dx * fz, hz = dx * fy - dy * fx
    const det = ex * hx + ey * hy + ez * hz
    if (Math.abs(det) < 1e-12) continue
    const ox = p[s] - ax, oy = p[s + 1] - ay, oz = p[s + 2] - az
    const m = (ox * hx + oy * hy + oz * hz) / det
    if (m < EDGE || m > 1 - EDGE) continue
    const qx = oy * ez - oz * ey, qy = oz * ex - ox * ez, qz = ox * ey - oy * ex
    const w = (dx * qx + dy * qy + dz * qz) / det
    if (w < EDGE || m + w > 1 - EDGE) continue
    const at = (fx * qx + fy * qy + fz * qz) / det
    if (at > EDGE && at < 1 - EDGE) return true
  }
  return false
}
