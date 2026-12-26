// SPDX-License-Identifier: AGPL-3.0-only
// The cut in hand, worked out from the store: the plane through the selected
// piece, or the ring drawn round it, and the face either opens — what is
// drawn on the part, and what the connectors are placed on. Each is kept
// until what it is made from changes: a piece of the full model is hundreds
// of thousands of triangles, and the face is asked for on every render.

import type { Vec3 } from '../../../src/core/types'
import { SeamField } from '../../../src/paint/seams'
import { closeRound, vertexFolds } from '../core/closeRound'
import { facePoint, planeFace, ringFace, type CutFace } from '../core/cutFace'
import { WindingTree } from '../../../src/core/deviation/winding'
import { FLEX_SIZE, fitJoint, jointRoom, ringsInside, usualGap, usualSpan, type FlexPlace, type FlexSpan, type Inside, type JointRoom } from '../core/flexJoint'
import type { PieceMesh } from '../core/pieceMesh'
import { edgeGraph, openPath, ringCap, type EdgeGraph, type RingCap } from '../core/ringCut'
import { boxRound } from '../core/scalePieces'
import { planeNormal, useAssemble, type Piece } from '../state/assembleStore'

export function selectedPiece(): Piece | null {
  const { pieces, selected } = useAssemble.getState()
  return pieces.find((p) => p.id === selected) ?? null
}

const boxes = new WeakMap<PieceMesh, { min: Vec3; max: Vec3 }>()

/** A piece's bounding box. */
export function boxOf(mesh: PieceMesh): { min: Vec3; max: Vec3 } {
  let box = boxes.get(mesh)
  if (!box) {
    const min: Vec3 = [Infinity, Infinity, Infinity]
    const max: Vec3 = [-Infinity, -Infinity, -Infinity]
    const p = mesh.positions
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k]
        if (p[i + k] > max[k]) max[k] = p[i + k]
      }
    }
    box = { min, max }
    boxes.set(mesh, box)
  }
  return box
}

/** The box round all the pieces: the model's size. */
export const boxOfAll = (pieces: readonly Piece[]) => boxRound(pieces.map((p) => boxOf(p.mesh)))

export const middleOf = (mesh: PieceMesh): Vec3 => {
  const { min, max } = boxOf(mesh)
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
}

/** How far the piece reaches each way along `n` from its middle: the range
 *  the plane can be moved through. */
export function reachAlong(mesh: PieceMesh, n: Vec3): { low: number; high: number } {
  const c = middleOf(mesh)
  let low = Infinity
  let high = -Infinity
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    const d = (p[i] - c[0]) * n[0] + (p[i + 1] - c[1]) * n[1] + (p[i + 2] - c[2]) * n[2]
    if (d < low) low = d
    if (d > high) high = d
  }
  return { low, high }
}

const graphs = new WeakMap<PieceMesh, EdgeGraph>()

export function graphOf(mesh: PieceMesh): EdgeGraph {
  let g = graphs.get(mesh)
  if (!g) {
    g = edgeGraph(mesh.indices, mesh.positions.length / 3)
    graphs.set(mesh, g)
  }
  return g
}

/** The radius of the grooves a ring's closing keeps to, as a share of the
 *  piece's size: what Colourise tells parts apart by. */
const GROOVE_SHARE = 1 / 25

const folds = new WeakMap<PieceMesh, Float32Array>()

/** How far the piece folds inward at each vertex. */
function foldsOf(mesh: PieceMesh): Float32Array {
  let f = folds.get(mesh)
  if (!f) {
    const { min, max } = boxOf(mesh)
    const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * GROOVE_SHARE
    f = vertexFolds(mesh.indices, mesh.positions.length / 3, new SeamField(mesh.positions, mesh.indices).folds(radius))
    folds.set(mesh, f)
  }
  return f
}

const solids = new WeakMap<PieceMesh, Inside>()

/** Whether a place is inside the piece: made the first time it is asked, a
 *  pass over the whole piece. */
function insideOf(mesh: PieceMesh): Inside {
  let inside = solids.get(mesh)
  if (!inside) {
    const tree = new WindingTree(mesh.positions, mesh.indices, { order: 2 })
    // Wound inside out it is a solid all the same.
    inside = (x, y, z) => Math.abs(tree.at(x, y, z)) > 0.5
    solids.set(mesh, inside)
  }
  return inside
}

/** `to` is `from` made `f` times as large about `c`: what was found of its
 *  edges, its grooves and its inside need not be found again. */
export function sameShape(from: PieceMesh, to: PieceMesh, f: number, c: Vec3): void {
  const inside = solids.get(from)
  if (inside) solids.set(to, (x, y, z) => inside(c[0] + (x - c[0]) / f, c[1] + (y - c[1]) / f, c[2] + (z - c[2]) / f))
  const g = graphs.get(from)
  if (g) graphs.set(to, g)
  const fold = folds.get(from)
  if (fold) folds.set(to, fold)
}

/** The plane in hand through the selected piece. */
export function planeInHand(): { origin: Vec3; normal: Vec3 } | null {
  const s = useAssemble.getState()
  const piece = selectedPiece()
  if (s.tool !== 'plane' || !piece) return null
  const normal = planeNormal(s.planeAxis, s.planeTiltA, s.planeTiltB)
  const c = middleOf(piece.mesh)
  return { origin: [c[0] + s.planeShift * normal[0], c[1] + s.planeShift * normal[1], c[2] + s.planeShift * normal[2]], normal }
}

interface RingInHand {
  mesh: PieceMesh
  stops: readonly number[]
  closed: boolean
  path: number[]
  /** The way back from the last stop to the first, both included, from two
   *  stops on: shown before the ring is closed. */
  back: number[] | null
  cap: RingCap | null
}

let ringKept: RingInHand | null = null

/** The ring drawn so far along the selected piece's surface: its vertices in
 *  order — closed, the way back to the first stop round the other side
 *  included — and, once closed, the surface that will close the cut. */
export function ringInHand(): RingInHand | null {
  const s = useAssemble.getState()
  const piece = selectedPiece()
  if (s.tool !== 'ring' || !piece || s.ringStops.length === 0) return null
  const same = ringKept && ringKept.mesh === piece.mesh && ringKept.stops === s.ringStops ? ringKept : null
  if (same && same.closed === s.ringClosed) return same
  const { positions, indices } = piece.mesh
  const g = graphOf(piece.mesh)
  let path = openPath(positions, g, s.ringStops)
  // The way back shown is the one taken: not looked for again on closing.
  const back = same ? same.back : s.ringStops.length >= 2 ? closeRound(positions, indices, g, path, foldsOf(piece.mesh)) : null
  let cap: RingCap | null = null
  if (s.ringClosed) {
    path = back ? [...path, ...back.slice(1, -1)] : []
    if (path.length >= 3) cap = ringCap(positions, path)
  }
  ringKept = { mesh: piece.mesh, stops: s.ringStops, closed: s.ringClosed, path, back, cap }
  return ringKept
}

let faceKept: { key: unknown[]; face: CutFace | null } | null = null

/** The face the cut in hand opens, or null while there is none yet: a ring
 *  not closed, or a plane that misses the piece. */
export function faceInHand(): CutFace | null {
  const s = useAssemble.getState()
  const piece = selectedPiece()
  if (!piece || !s.tool) return null
  const key = [piece.mesh, s.tool, s.planeAxis, s.planeTiltA, s.planeTiltB, s.planeShift, s.ringStops, s.ringClosed]
  if (faceKept && faceKept.key.length === key.length && faceKept.key.every((k, i) => k === key[i])) return faceKept.face
  let face: CutFace | null = null
  if (s.tool === 'plane') {
    const plane = planeInHand()
    if (plane) {
      face = planeFace(piece.mesh.positions, piece.mesh.indices, plane.origin, plane.normal)
      if (face.loops.length === 0) face = null
    }
  } else {
    const ring = ringInHand()
    if (ring?.closed && ring.cap) {
      const pts = new Float32Array(ring.path.length * 3)
      ring.path.forEach((v, i) => pts.set(piece.mesh.positions.subarray(v * 3, v * 3 + 3), i * 3))
      face = ringFace(pts, ring.cap.centre, ring.cap.normal)
    }
  }
  faceKept = { key, face }
  return face
}

/** Where along the joint in hand the cut goes. */
export function flexSpanInHand(): FlexSpan {
  const { flexSpan, flexStyle } = useAssemble.getState()
  return flexSpan ?? usualSpan(flexStyle)
}

/** The gap of the joint in hand. */
export function flexGapInHand(): number {
  const { flexGap, flexStyle } = useAssemble.getState()
  return flexGap ?? usualGap(flexStyle)
}

let flexKept: { key: unknown[]; tries: FlexPlace[] } | null = null

/** Where the flexible joint in hand may go, best first — where it was put, or
 *  where it fits best; none when the face has no room for it. */
export function flexInHand(): FlexPlace[] {
  const s = useAssemble.getState()
  const face = s.connKind === 'flex' ? faceInHand() : null
  if (!face) return []
  const key = [face, s.connectors, s.flexStyle, s.flexSpan, s.flexSize, s.flexGap, s.flexTurn]
  if (flexKept && flexKept.key.every((k, i) => k === key[i])) return flexKept.tries
  const piece = selectedPiece()!
  // Those whose rings stand out of the piece past the cut are none.
  const gap = flexGapInHand()
  const tries = fitJoint(face, gap, s.connectors[0] ?? null, s.flexSize, s.flexTurn, (p) => ringsInside(insideOf(piece.mesh), p, face.normal, gap), s.flexStyle, flexSpanInHand())
  flexKept = { key, tries }
  return tries
}

let roomKept: { tries: FlexPlace[]; face: CutFace; room: JointRoom | null } | null = null

/** What the flexible joint in hand needs of the cut's face; null while there
 *  is no such joint in hand. */
export function flexRoomInHand(): JointRoom | null {
  const s = useAssemble.getState()
  const face = s.connKind === 'flex' ? faceInHand() : null
  if (!face) return null
  // The places tried are a new list whenever the joint or the face changes.
  const tries = flexInHand()
  if (!roomKept || roomKept.tries !== tries || roomKept.face !== face) {
    roomKept = { tries, face, room: jointRoom(face, insideOf(selectedPiece()!.mesh), flexGapInHand(), s.connectors[0] ?? null, s.flexSize, tries[0] ?? null, s.flexTurn, s.flexStyle, flexSpanInHand()) }
  }
  return roomKept.room
}

/** The thickness shown while none is set and none fits. */
export const flexSizeShown = (): number => useAssemble.getState().flexSize ?? flexInHand()[0]?.size ?? FLEX_SIZE.advised

/** The connectors placed, in the piece's coordinates. */
export function connectorPoints(face: CutFace): Vec3[] {
  return useAssemble.getState().connectors.map((c) => facePoint(face, c.x, c.y))
}
