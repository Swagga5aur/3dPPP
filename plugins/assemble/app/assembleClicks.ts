// SPDX-License-Identifier: AGPL-3.0-only
// A click in the viewport while Assemble is on screen, by what is in hand:
// none — the piece under it selected; a plane — the plane moved through the
// spot; a ring — a stop added, or the ring closed on its first; placing
// connectors — one put on the face there, or the one there taken away. And
// what the viewport shows of the cut in hand.

import type { PluginHost } from '../../../src/plugins/api'
import { facePoint, insideFace, onFace } from '../core/cutFace'
import { jointFrame, jointPivot, jointRings } from '../core/flexJoint'
import { useAssemble } from '../state/assembleStore'
import { assembleSceneOf, type CutPreview } from '../viewer/assembleScene'
import { msg } from '../words'
import { boxOf, faceInHand, flexGapInHand, flexRoomInHand, middleOf, planeInHand, ringInHand, selectedPiece } from './cutInHand'

/** A click this near the ring's first stop, in pixels, closes it. */
const CLOSE_PIXELS = 14

export function clickAt(host: PluginHost, x: number, y: number): boolean {
  const scene = assembleSceneOf(host.sceneRef.current)
  const s = useAssemble.getState()
  if (!scene || s.busy) return false
  const piece = selectedPiece()
  if (!s.tool || !piece) {
    const hit = scene.pick(x, y)
    if (!hit) return false
    s.select(hit.id)
    return true
  }
  if (s.placing) {
    const face = faceInHand()
    if (!face) return true
    const at = scene.onPlane(x, y, face.origin, face.normal)
    if (!at) return true
    const [fx, fy] = onFace(face, at)
    // A click on one placed takes it away, wherever it is.
    const near = s.connKind !== 'flex' && s.connectors.some((c) => Math.hypot(c.x - fx, c.y - fy) < s.connSize)
    if (!near && !insideFace(face, fx, fy)) {
      useAssemble.setState({ notice: { text: msg('assemble.connect.offFace'), bad: true } })
      return true
    }
    useAssemble.setState({ notice: null })
    s.toggleConnector({ x: fx, y: fy }, s.connSize)
    return true
  }
  const hit = scene.pick(x, y, piece.id)
  if (!hit) return false
  if (s.tool === 'plane') {
    const plane = planeInHand()
    if (!plane) return true
    const c = middleOf(piece.mesh)
    const n = plane.normal
    s.setPlane({ planeShift: (hit.point[0] - c[0]) * n[0] + (hit.point[1] - c[1]) * n[1] + (hit.point[2] - c[2]) * n[2] })
    return true
  }
  if (s.ringClosed) return true
  // The corner of the triangle hit nearest the spot.
  const { positions, indices } = piece.mesh
  let vertex = indices[hit.triangle * 3]
  let best = Infinity
  for (let k = 0; k < 3; k++) {
    const v = indices[hit.triangle * 3 + k]
    const d = Math.hypot(positions[v * 3] - hit.point[0], positions[v * 3 + 1] - hit.point[1], positions[v * 3 + 2] - hit.point[2])
    if (d < best) {
      best = d
      vertex = v
    }
  }
  if (s.ringStops.length >= 2) {
    const first = s.ringStops[0]
    const a = scene.toScreen([positions[first * 3], positions[first * 3 + 1], positions[first * 3 + 2]])
    if (Math.hypot(a.x - x, a.y - y) < CLOSE_PIXELS || vertex === first) {
      s.closeRing()
      return true
    }
  }
  s.addStop(vertex)
  return true
}

const pointsOf = (positions: Float32Array, list: readonly number[]): Float32Array => {
  const out = new Float32Array(list.length * 3)
  list.forEach((v, i) => out.set(positions.subarray(v * 3, v * 3 + 3), i * 3))
  return out
}

/** The cut in hand as the viewport draws it. */
export function previewOf(): CutPreview | null {
  const s = useAssemble.getState()
  const piece = selectedPiece()
  if (!piece || !s.tool) return null
  const face = faceInHand()
  const { min, max } = boxOf(piece.mesh)
  const size = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
  const flexible = s.connKind === 'flex'
  const room = flexRoomInHand()
  const both = face && room ? jointRings(room.place, face.normal, flexGapInHand()) : null
  const rings = both ? [both.minus, both.plus] : []
  const frame = face && room ? jointFrame(face.normal, room.place.turn) : null
  const hinge = s.flexStyle !== 'rings'
  const swing =
    room && both && frame
      ? { at: jointPivot(room.place, face!.normal, flexGapInHand()), x: frame.x, y: hinge ? frame.z : frame.y, bend: s.flexBend, length: Math.max(3 * Math.max(both.minus.R, both.plus.R), size * 0.1) }
      : null
  const connectors = face && !flexible ? s.connectors.map((c) => ({ point: facePoint(face, c.x, c.y), ok: insideFace(face, c.x, c.y) })) : []
  const connector = face && !flexible ? { shape: s.connShape, size: s.connSize, depth: s.connDepth, axis: face.normal } : null
  if (s.tool === 'plane') {
    const plane = planeInHand()
    return {
      kind: 'plane',
      plane: plane ? { ...plane, size: size * 1.1 } : null,
      face,
      ring: null,
      ringClosed: false,
      back: null,
      stops: null,
      cap: null,
      connectors,
      connector,
      rings,
      room,
      swing,
      arrow: face ? { origin: face.origin, normal: face.normal, length: size * 0.2 } : null,
    }
  }
  const ring = ringInHand()
  return {
    kind: 'ring',
    plane: null,
    face,
    ring: ring ? pointsOf(piece.mesh.positions, ring.path) : null,
    ringClosed: ring?.closed ?? false,
    back: ring?.back && !ring.closed ? pointsOf(piece.mesh.positions, ring.back) : null,
    stops: pointsOf(piece.mesh.positions, s.ringStops),
    cap: ring?.cap?.triangles ?? null,
    connectors,
    connector,
    rings,
    room,
    swing,
    arrow: face ? { origin: face.origin, normal: face.normal, length: size * 0.2 } : null,
  }
}
