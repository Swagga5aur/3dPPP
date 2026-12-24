// SPDX-License-Identifier: AGPL-3.0-only
// Pieces linked by flexible joints, which are printed together where they
// are: laid apart, or on their own, their rings would no longer be linked.

import type { PieceMesh } from './pieceMesh'

interface Linkable {
  name: string
  rings: readonly { joint: number }[]
}

/** The pieces in groups, each of those linked to one another by joints,
 *  straight or through others; a piece with no joint is a group alone. */
export function linkedGroups<T extends Linkable>(pieces: readonly T[]): T[][] {
  const left = new Set(pieces)
  const groups: T[][] = []
  for (const first of pieces) {
    if (!left.delete(first)) continue
    const group = [first]
    for (let i = 0; i < group.length; i++) {
      const joints = new Set(group[i].rings.map((r) => r.joint))
      for (const p of left) {
        if (!p.rings.some((r) => joints.has(r.joint))) continue
        left.delete(p)
        group.push(p)
      }
    }
    groups.push(group)
  }
  return groups
}

/** What a group is called in a file: after its first piece. */
export const jointName = (group: readonly Linkable[]): string => group[0].name

/** Several pieces' meshes as one, each where it is. */
export function merged(meshes: readonly PieceMesh[]): PieceMesh {
  if (meshes.length === 1) return meshes[0]
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0))
  const indices = new Uint32Array(meshes.reduce((n, m) => n + m.indices.length, 0))
  const labels = meshes.some((m) => m.labels) ? new Uint8Array(indices.length / 3) : null
  let v = 0
  let t = 0
  for (const m of meshes) {
    positions.set(m.positions, v * 3)
    for (let i = 0; i < m.indices.length; i++) indices[t * 3 + i] = m.indices[i] + v
    if (labels && m.labels) labels.set(m.labels, t)
    v += m.positions.length / 3
    t += m.indices.length / 3
  }
  return { positions, indices, labels }
}
