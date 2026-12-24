// SPDX-License-Identifier: AGPL-3.0-only
// The Rig workspace's state: the model as it was taken in, the skeleton
// placed in it and the pose it is put in, and how the surface hangs on the
// skeleton.

import { create } from 'zustand'
import type { Message } from '../../../src/i18n'
import type { Binding } from '../core/bind'
import type { PaintSnapshot, TrianglePaint } from '../../../src/paint/trianglePaint'
import type { Sides } from '../core/mirror'
import type { WingKind } from '../core/wings'
import type { Joint, Pose } from '../core/skeleton'

export interface RigMesh {
  /** xyz per vertex, in the frame the scan is shown in, unposed. */
  positions: Float32Array
  indices: Uint32Array
  /** Each triangle's colour — 0 bare, k the palette's k-th — or null for an
   *  unpainted model. */
  labels: Uint8Array | null
}

/** The surface measured from the bones, and of what: it holds only while the
 *  model and the joints' places are these. */
export interface Bound extends Binding {
  mesh: RigMesh
  key: string
}

export type FixTool = 'brush' | 'part' | 'fill'
export const SOFT = 0.4
export const PART_SHARE = { start: 1 / 25, min: 1 / 1000, max: 1 / 4 }

interface RigState {
  mesh: RigMesh | null
  /** The colours the labels name — null for an unpainted model — and the
   *  colour of a bare triangle. */
  palette: readonly string[] | null
  bare: string
  /** The paint the model was taken in with: its offer's version, or null. */
  paintVersion: number | null

  joints: readonly Joint[]
  nextId: number
  pose: Pose
  selected: number | null
  /** Placing joints, painting what stays still, or posing the model. */
  mode: 'build' | 'fix' | 'pose'
  /** A drag turns only the joint before the one dragged, not the limb. */
  one: boolean

  /** What is done to a joint is done to its like on the other side; and the
   *  plane between the sides, null until it is first asked for. */
  mirror: boolean
  sides: Sides | null

  /** What stays still whatever the joints do, painted on the scan's own
   *  triangles — so it stays when the model is coloured otherwise — and
   *  changed in place; null until the model is taken in. */
  area: TrianglePaint | null
  /** The same as last finished, for the undo history, the project file and
   *  the surface; null for nothing. */
  fixed: PaintSnapshot | null
  /** What each label of the area goes with, label 1 first: a joint, by its
   *  id, or 0 to stay still. */
  owners: readonly number[]
  /** What is painted next stays still, or goes with the joint in hand. */
  paintFor: 'still' | 'joint'
  /** Rises when the area is put back whole: what it is drawn again on. */
  restored: number
  /** How far round the area the surface goes over from still to moving, 0
   *  to 1. */
  soft: number
  tool: FixTool
  erase: boolean
  /** The groove size the Part tool tells parts by, a share of the model's
   *  size. */
  partShare: number
  /** A stroke of the brush is under way. */
  stroking: boolean

  bound: Bound | null
  /** The parts offered as wings, painted 1, 2 … on the scan's triangles, while
   *  it is asked what they are. */
  asking: TrianglePaint | null
  /** What each of them is: the guess, then the answer so far; and the answer
   *  given last, which the skeleton is suggested with. */
  wings: readonly WingKind[]
  kinds: readonly WingKind[]
  /** How many limbs the skeleton was suggested with; null for one placed by
   *  hand. */
  limbs: number | null
  busy: boolean
  /** Where the pose runs the surface into itself: null not looked, or not
   *  since it changed. */
  clashes: Float32Array | null
  notice: { text: Message; bad: boolean } | null
  /** The pose is lent to the other workspaces. */
  lent: boolean
}

export const RIG_START = {
  mesh: null,
  palette: null,
  bare: '#8b9099',
  paintVersion: null,
  joints: [],
  nextId: 1,
  pose: {},
  selected: null,
  mode: 'build',
  one: false,
  mirror: false,
  sides: null,
  area: null,
  fixed: null,
  owners: [0],
  paintFor: 'still',
  restored: 0,
  soft: SOFT,
  tool: 'brush',
  erase: false,
  partShare: PART_SHARE.start,
  stroking: false,
  bound: null,
  limbs: null,
  asking: null,
  wings: [],
  kinds: [],
  busy: false,
  clashes: null,
  notice: null,
  lent: false,
} as const satisfies RigState

export const useRig = create<RigState>(() => ({ ...RIG_START }))

/** What the surface's distances depend on of the skeleton: where the joints
 *  are and how they hang together, not how stiff they are. */
export const placesKey = (joints: readonly Joint[]): string => joints.map((j) => `${j.id}<${j.parent}@${j.at.join()}`).join(' ')

/** The label paint for `id` is laid down with — 0 for what stays still — its
 *  place in `owners`, or the next one free. */
export const labelFor = (owners: readonly number[], id: number): number => (owners.indexOf(id) >= 0 ? owners.indexOf(id) : owners.length) + 1

/** Whether the pose turns anything. */
export const isPosed = (pose: Pose): boolean => Object.values(pose).some((q) => Math.abs(q[3]) < 1 - 1e-9)
