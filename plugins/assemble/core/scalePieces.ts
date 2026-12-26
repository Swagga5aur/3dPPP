// SPDX-License-Identifier: AGPL-3.0-only
// The pieces made larger or smaller, all by the same factor about one place,
// so they go on fitting together. Everything of theirs goes along: the rings
// of flexible joints, and with them the air between them.

import type { Vec3 } from '../../../src/core/types'
import type { JointRing } from './flexJoint'
import type { PieceMesh } from './pieceMesh'

/** How large the model may be made, as a share of its size as loaded. */
export const SCALE_RANGE = { min: 0.01, max: 100 } as const

interface Scalable {
  mesh: PieceMesh
  rings: readonly JointRing[]
}

/** The box round all the pieces. */
export function boxRound(boxes: readonly { min: Vec3; max: Vec3 }[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const b of boxes) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], b.min[k])
      max[k] = Math.max(max[k], b.max[k])
    }
  }
  return { min, max }
}

/** What a model is scaled about: the middle of its foot, so it stays standing
 *  where it stands. */
export const footOf = ({ min, max }: { min: Vec3; max: Vec3 }): Vec3 => [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]]

/** A piece scaled by `f` about `c`. Its triangles stay as they are numbered,
 *  and so does all that names them. */
export function scaledPiece<T extends Scalable>(piece: T, f: number, c: Vec3): T {
  const from = piece.mesh.positions
  const positions = new Float32Array(from.length)
  for (let i = 0; i < from.length; i++) positions[i] = c[i % 3] + (from[i] - c[i % 3]) * f
  const rings = piece.rings.map((r) => ({
    ...r,
    at: [c[0] + (r.at[0] - c[0]) * f, c[1] + (r.at[1] - c[1]) * f, c[2] + (r.at[2] - c[2]) * f] as Vec3,
    R: r.R * f,
    r: r.r * f,
    ...(r.rod ? { rod: [r.rod[0] * f, r.rod[1] * f] as [number, number] } : {}),
  }))
  return { ...piece, mesh: { ...piece.mesh, positions }, rings }
}
