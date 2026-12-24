// SPDX-License-Identifier: AGPL-3.0-only
// What the workspace asks of its part of the mesh worker (../worker.ts): the
// surface measured from the bones, a skeleton suggested, the parts that may be
// wings, the plane between the model's two sides, and a pose looked over for places where it runs into
// itself. The answers are Binding (bind.ts), Suggestion (suggest.ts),
// WingsFound (wings.ts), Sides (mirror.ts) or null, and Clashes (clash.ts).

import type { BoneGroup } from './bind'
import type { WingKind } from './wings'

export const RIG = 'rig'

export interface BindRequest {
  positions: Float32Array
  indices: Uint32Array
  groups: BoneGroup[]
}

export interface SuggestRequest {
  positions: Float32Array
  indices: Uint32Array
  /** How many limbs; null for as many as stand out. */
  limbs: number | null
  /** What each part offered as a wing is; empty when it was not asked. */
  kinds: readonly WingKind[]
}

/** For `sides`, and for `wings`. */
export interface SidesRequest {
  positions: Float32Array
  indices: Uint32Array
}

export interface ClashRequest {
  rest: Float32Array
  posed: Float32Array
  indices: Uint32Array
  alone: Int16Array
}
