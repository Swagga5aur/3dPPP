// SPDX-License-Identifier: AGPL-3.0-only
// A piece of the model as Assemble keeps it: its own vertices, its triangles,
// and the colour each triangle was painted — or none, for a model that was
// never painted. What every cut and connector works on, and hands back.

import type { Vec3 } from '../../../src/core/types'

export interface PieceMesh {
  /** xyz per vertex, in the frame the scan is shown in. */
  positions: Float32Array
  indices: Uint32Array
  /** Each triangle's colour — 0 bare, k the palette's k-th — or null for an
   *  unpainted model. */
  labels: Uint8Array | null
}

/** The triangles `tris` of a mesh as a piece of their own, carrying only
 *  the vertices they use — in the order first used. `labels` is per
 *  triangle of `tris`. */
export function compactMesh(positions: Float32Array, tris: ArrayLike<number>, labels: Uint8Array | null): PieceMesh {
  const map = new Map<number, number>()
  const indices = new Uint32Array(tris.length)
  const kept: number[] = []
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i]
    let to = map.get(v)
    if (to === undefined) {
      to = kept.length
      map.set(v, to)
      kept.push(v)
    }
    indices[i] = to
  }
  const out = new Float32Array(kept.length * 3)
  kept.forEach((v, i) => out.set(positions.subarray(v * 3, v * 3 + 3), i * 3))
  return { positions: out, indices, labels }
}

/** Key of the undirected edge between two vertices. */
export const edgeKey = (a: number, b: number, vertices: number) => (a < b ? a * vertices + b : b * vertices + a)

/**
 * Every triangle's colour, those not known (−1) — a cut's face, a peg's
 * wall — given the colour of the nearest known one across the edges, so the
 * face a cut opens through a red arm is red to its middle, and where it
 * runs from red into blue it parts halfway. Left bare where no triangle of
 * its shell is known.
 */
export function fillLabels(indices: Uint32Array, vertexCount: number, known: Int16Array): Uint8Array {
  const n = indices.length / 3
  const out = new Uint8Array(n)
  const queue = new Int32Array(n)
  let head = 0
  let tail = 0
  const label = Int16Array.from(known)
  for (let t = 0; t < n; t++) if (label[t] >= 0) queue[tail++] = t
  if (tail === n) {
    for (let t = 0; t < n; t++) out[t] = label[t]
    return out
  }
  // The triangles on each edge, both of them on a closed mesh.
  const edges = new Map<number, number>()
  const other = new Int32Array(n * 3).fill(-1)
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(indices[t * 3 + k], indices[t * 3 + ((k + 1) % 3)], vertexCount)
      const seen = edges.get(key)
      if (seen === undefined) edges.set(key, t * 3 + k)
      else {
        other[t * 3 + k] = Math.floor(seen / 3)
        other[seen] = t
      }
    }
  }
  while (head < tail) {
    const t = queue[head++]
    for (let k = 0; k < 3; k++) {
      const u = other[t * 3 + k]
      if (u < 0 || label[u] >= 0) continue
      label[u] = label[t]
      queue[tail++] = u
    }
  }
  for (let t = 0; t < n; t++) out[t] = Math.max(0, label[t])
  return out
}

/** The volume a closed mesh encloses, by the divergence theorem. */
export function meshVolume(positions: Float32Array, indices: Uint32Array): number {
  let six = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2]
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2]
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2]
    six += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  return six / 6
}

/** The middle of a mesh's surface, weighted by area — where a piece is
 *  pushed away from when the pieces are drawn apart. */
export function surfaceCentre(positions: Float32Array, indices: Uint32Array): Vec3 {
  let sx = 0, sy = 0, sz = 0, total = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    total += area
    sx += (area * (positions[a] + positions[b] + positions[c])) / 3
    sy += (area * (positions[a + 1] + positions[b + 1] + positions[c + 1])) / 3
    sz += (area * (positions[a + 2] + positions[b + 2] + positions[c + 2])) / 3
  }
  return total > 0 ? [sx / total, sy / total, sz / total] : [0, 0, 0]
}

/** The area of the triangles listed, or of all. */
export function surfaceArea(positions: Float32Array, indices: ArrayLike<number>): number {
  let total = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    total += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }
  return total
}

/** Vertices at exactly the same place made one — an STL's corners come once
 *  per triangle — and triangles that lose a corner to it dropped. */
export function weldExact(mesh: PieceMesh): PieceMesh {
  const n = mesh.positions.length / 3
  const at = new Map<string, number>()
  const map = new Uint32Array(n)
  const kept: number[] = []
  for (let v = 0; v < n; v++) {
    const x = mesh.positions[v * 3], y = mesh.positions[v * 3 + 1], z = mesh.positions[v * 3 + 2]
    const key = `${x},${y},${z}`
    let to = at.get(key)
    if (to === undefined) {
      to = kept.length / 3
      at.set(key, to)
      kept.push(x, y, z)
    }
    map[v] = to
  }
  if (kept.length === mesh.positions.length) return mesh
  const tris: number[] = []
  const labels: number[] = []
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = map[mesh.indices[t]], b = map[mesh.indices[t + 1]], c = map[mesh.indices[t + 2]]
    if (a === b || b === c || a === c) continue
    tris.push(a, b, c)
    if (mesh.labels) labels.push(mesh.labels[t / 3])
  }
  return { positions: Float32Array.from(kept), indices: Uint32Array.from(tris), labels: mesh.labels ? Uint8Array.from(labels) : null }
}

/** Edges had by one triangle only, or walked the same way by two: what
 *  keeps a mesh from enclosing a volume, which Manifold needs. */
export function openEdges(indices: Uint32Array, vertexCount: number): number {
  const uses = new Map<number, number>()
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + ((k + 1) % 3)]
      // Directed: +1 one way, +1e6 the other, so a pair walked both ways
      // once each reads 1000001.
      const key = edgeKey(a, b, vertexCount)
      uses.set(key, (uses.get(key) ?? 0) + (a < b ? 1 : 1e6))
    }
  }
  let open = 0
  for (const u of uses.values()) if (u !== 1000001) open++
  return open
}
