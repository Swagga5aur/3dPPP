// SPDX-License-Identifier: AGPL-3.0-only
// What the workspace asks of its part of the mesh worker, and what comes
// back: a cut, made whole there so the page keeps drawing while Manifold
// works on a large piece.

import type { Vec3 } from '../../../src/core/types'
import type { Connectors, CutResult } from './cutSolid'
import type { Flex, JointRing } from './flexJoint'
import type { PieceMesh } from './pieceMesh'

export const ASSEMBLE = 'assemble'

export type CutRequest = {
  /** A flexible joint, instead of connectors. */
  flex: Flex | null
  /** The rings of the joints the piece has already, to keep whole. */
  held: JointRing[]
} & (
  | { how: 'plane'; piece: PieceMesh; origin: Vec3; normal: Vec3; connectors: Connectors | null; capLabel: number | 'around' }
  | { how: 'ring'; piece: PieceMesh; ring: number[]; connectors: Connectors | null; capLabel: number | 'around' }
)

export type CutReply = CutResult

/** The buffers of a piece, to hand over rather than copy. */
export const pieceBuffers = (p: PieceMesh): ArrayBuffer[] =>
  [p.positions.buffer, p.indices.buffer, ...(p.labels ? [p.labels.buffer] : [])] as ArrayBuffer[]
