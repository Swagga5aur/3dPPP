// SPDX-License-Identifier: AGPL-3.0-only
// The cuts and connectors as solids, by Manifold (Apache-2.0): a piece split
// in two by a plane, and the connectors that hold two pieces together across
// the face between them — a peg on one and a hole a clearance larger in the
// other, or a hole in each for a loose dowel, printed or bought.
//
// Manifold needs every piece closed, and is exact on closed meshes. Each
// triangle goes in numbered by its place in the piece (its faceID), and comes
// out numbered so, cut or not, wherever it came from the piece: its colour
// is read back by that number. What the cut and the connectors add — the cut's
// face, a peg's wall, a hole's — comes from another solid, and is coloured
// from the surface round it, or in the colour chosen for cut faces.

import type { Manifold, ManifoldToplevel, Mesh } from 'manifold-3d'
import { MessageError } from '../../../src/i18n'
import { orthoBasis } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { msg } from '../words'
import { planeFace, facePoint } from './cutFace'
import { flexJoint, holdsRing, type Flex, type JointRing } from './flexJoint'
import { fillLabels, openEdges, type PieceMesh } from './pieceMesh'
import { ringCap, SidesJoined, splitByRing, type RingCap, type RingSplit } from './ringCut'

/** How the pieces of a cut are held together. */
export interface ConnectorSettings {
  /** A peg on one piece into a hole in the other, or a hole in each for a
   *  loose dowel. */
  kind: 'peg' | 'dowel'
  shape: 'round' | 'square'
  /** Across the peg or dowel, mm: a square's side. */
  size: number
  /** How far it reaches into each piece, mm. */
  depth: number
  /** How much larger a hole is than what goes in it, all round, mm. */
  clearance: number
  /** Which piece the peg stands on: the + side of the cut or the −. */
  pegOnPlus: boolean
}

export interface Connectors extends ConnectorSettings {
  /** Where each sits on the cut's face, in the piece's coordinates. */
  points: Vec3[]
  /** The cut's direction, from its − side to its +. */
  axis: Vec3
}

/** What the cut makes. */
export interface CutResult {
  plus: PieceMesh
  minus: PieceMesh
  /** The dowels to print, one each. */
  dowels: PieceMesh[]
  /** The connectors that break out of a piece's surface — a hole through
   *  its wall, a peg's root out the far side — by their number from 1. */
  breaksOut: number[]
  /** The rings of the flexible joint made, one on each piece. */
  rings: { plus: JointRing; minus: JointRing } | null
  /** Which piece each ring the piece already had went with. */
  held: ('plus' | 'minus')[]
}

/** Round pegs and holes go round in this many straight steps. */
const SEGMENTS = 48

/** How far a hole or a peg may come out from what it should be, as a share
 *  of its volume, before it counts as breaking out. */
const SPARE = 0.05

/** A piece as a Manifold, its triangles numbered by their place in it, and
 *  the id its triangles come out of every boolean marked with. (A Manifold
 *  read from a mesh is no original of its own — originalID() says −1 — so
 *  the id is reserved and given it here.) */
function solidOf(wasm: ManifoldToplevel, piece: PieceMesh, made: Manifold[]): { solid: Manifold; id: number } {
  const n = piece.indices.length / 3
  const id = wasm.Manifold.reserveIDs(1)
  const mesh = new wasm.Mesh({
    numProp: 3,
    vertProperties: piece.positions,
    triVerts: piece.indices,
    faceID: Uint32Array.from({ length: n }, (_, i) => i),
    runIndex: Uint32Array.from([0, n * 3]),
    runOriginalID: Uint32Array.from([id]),
  })
  mesh.merge()
  let solid: Manifold
  try {
    solid = new wasm.Manifold(mesh)
  } catch {
    throw new MessageError(msg('assemble.error.notClosed', { n: Math.max(1, openEdges(piece.indices, piece.positions.length / 3)) }))
  }
  made.push(solid)
  if (solid.status() !== 'NoError' || solid.isEmpty()) {
    throw new MessageError(msg('assemble.error.notClosed', { n: Math.max(1, openEdges(piece.indices, piece.positions.length / 3)) }))
  }
  return { solid, id }
}

/** A Manifold's surface as a piece: the triangles of `from` keep their
 *  colour from `labels` by their number; every other triangle takes
 *  `capLabel`, or with 'around' the colour round it. */
function pieceOf(solid: Manifold, from: number, labels: Uint8Array | null, capLabel: number | 'around'): PieceMesh {
  const mesh: Mesh = solid.getMesh()
  const np = mesh.numProp
  const count = mesh.vertProperties.length / np
  const positions = new Float32Array(count * 3)
  for (let v = 0; v < count; v++) {
    positions[v * 3] = mesh.vertProperties[v * np]
    positions[v * 3 + 1] = mesh.vertProperties[v * np + 1]
    positions[v * 3 + 2] = mesh.vertProperties[v * np + 2]
  }
  const indices = Uint32Array.from(mesh.triVerts)
  if (!labels) return { positions, indices, labels: null }
  const n = indices.length / 3
  const known = new Int16Array(n).fill(capLabel === 'around' ? -1 : capLabel)
  for (let r = 0; r < mesh.runOriginalID.length; r++) {
    if (mesh.runOriginalID[r] !== from) continue
    for (let t = mesh.runIndex[r] / 3; t < mesh.runIndex[r + 1] / 3; t++) {
      const f = mesh.faceID[t]
      if (f < labels.length) known[t] = labels[f]
    }
  }
  return { positions, indices, labels: fillLabels(indices, count, known) }
}

/** A peg's or a hole's solid: `size` across, from `z0` to `z1` along `axis`
 *  past `at`. Squares are turned the same way for every connector of a cut,
 *  so a square peg meets its square hole. */
function prism(wasm: ManifoldToplevel, shape: 'round' | 'square', size: number, z0: number, z1: number, at: Vec3, axis: Vec3, made: Manifold[]): Manifold {
  const h = z1 - z0
  const r = size / 2
  const base =
    shape === 'round'
      ? wasm.Manifold.cylinder(h, r, r, SEGMENTS)
      : wasm.Manifold.cube([size, size, h]).translate([-r, -r, 0])
  made.push(base)
  const [u, v] = orthoBasis(axis)
  const t: Vec3 = [at[0] + z0 * axis[0], at[1] + z0 * axis[1], at[2] + z0 * axis[2]]
  const placed = base.transform([u[0], u[1], u[2], 0, v[0], v[1], v[2], 0, axis[0], axis[1], axis[2], 0, t[0], t[1], t[2], 1])
  made.push(placed)
  return placed
}

const unionOf = (wasm: ManifoldToplevel, solids: Manifold[], made: Manifold[]): Manifold => {
  if (solids.length === 1) return solids[0]
  const u = wasm.Manifold.union(solids)
  made.push(u)
  return u
}

/** Put the connectors into the two pieces of a cut, as solids. */
function connect(
  wasm: ManifoldToplevel,
  plus: Manifold,
  minus: Manifold,
  c: Connectors,
  made: Manifold[],
): { plus: Manifold; minus: Manifold; dowels: Manifold[]; breaksOut: number[] } {
  const len = Math.hypot(c.axis[0], c.axis[1], c.axis[2])
  const axis: Vec3 = [c.axis[0] / len, c.axis[1] / len, c.axis[2] / len]
  const hole = c.size + 2 * c.clearance
  const breaksOut = new Set<number>()
  // How much a boolean changed a piece against what it should have: a hole
  // that comes out short has broken out of the piece's surface.
  const short = (before: Manifold, after: Manifold, solid: Manifold, sign: 1 | -1, share = 1) =>
    sign * (after.volume() - before.volume()) < (1 - SPARE) * solid.volume() * share
  const over = (before: Manifold, after: Manifold, solid: Manifold, share: number) =>
    after.volume() - before.volume() > (1 + SPARE) * solid.volume() * share
  const keep = (x: Manifold) => {
    made.push(x)
    return x
  }

  if (c.kind === 'peg') {
    // Along `into`, from the peg's piece into the other.
    const into: Vec3 = c.pegOnPlus ? [-axis[0], -axis[1], -axis[2]] : axis
    const pegs = c.points.map((p) => prism(wasm, c.shape, c.size, -c.depth, c.depth, p, into, made))
    const holes = c.points.map((p) => prism(wasm, c.shape, hole, -c.depth, c.depth + c.clearance, p, into, made))
    const pegAll = unionOf(wasm, pegs, made)
    const holeAll = unionOf(wasm, holes, made)
    const own = c.pegOnPlus ? plus : minus
    const other = c.pegOnPlus ? minus : plus
    const grown = keep(own.add(pegAll))
    const bored = keep(other.subtract(holeAll))
    // Half of each peg stands out of its piece; its hole's far half is in
    // the other — all of it, unless it breaks out.
    const pegWrong = over(own, grown, pegAll, 0.5)
    const holeWrong = short(other, bored, holeAll, -1, (c.depth + c.clearance) / (2 * c.depth + c.clearance))
    if (pegWrong || holeWrong) {
      c.points.forEach((_, i) => {
        const one = (x: Manifold, s: Manifold, sign: 1 | -1, share: number, overCheck: boolean) => {
          const after = keep(sign > 0 ? x.add(s) : x.subtract(s))
          return overCheck ? over(x, after, s, share) : short(x, after, s, -1, share)
        }
        if ((pegWrong && one(own, pegs[i], 1, 0.5, true)) || (holeWrong && one(other, holes[i], -1, (c.depth + c.clearance) / (2 * c.depth + c.clearance), false))) {
          breaksOut.add(i + 1)
        }
      })
    }
    return { plus: c.pegOnPlus ? grown : bored, minus: c.pegOnPlus ? bored : grown, dowels: [], breaksOut: [...breaksOut] }
  }

  // A dowel: the same hole in each piece, half its length deep each side.
  const reach = c.depth + c.clearance
  const holes = c.points.map((p) => prism(wasm, c.shape, hole, -reach, reach, p, axis, made))
  const holeAll = unionOf(wasm, holes, made)
  const plusBored = keep(plus.subtract(holeAll))
  const minusBored = keep(minus.subtract(holeAll))
  if (short(plus, plusBored, holeAll, -1, 0.5) || short(minus, minusBored, holeAll, -1, 0.5)) {
    holes.forEach((h, i) => {
      const a = keep(plus.subtract(h))
      const b = keep(minus.subtract(h))
      if (short(plus, a, h, -1, 0.5) || short(minus, b, h, -1, 0.5)) breaksOut.add(i + 1)
    })
  }
  const dowels = c.points.map((p) => prism(wasm, c.shape, c.size, -c.depth, c.depth, p, axis, made))
  return { plus: plusBored, minus: minusBored, dowels, breaksOut: [...breaksOut] }
}

/** A dowel as a piece of its own, bare. */
function dowelPiece(solid: Manifold, painted: boolean): PieceMesh {
  const mesh = solid.getMesh()
  const np = mesh.numProp
  const count = mesh.vertProperties.length / np
  const positions = new Float32Array(count * 3)
  for (let v = 0; v < count; v++) for (let k = 0; k < 3; k++) positions[v * 3 + k] = mesh.vertProperties[v * np + k]
  const indices = Uint32Array.from(mesh.triVerts)
  return { positions, indices, labels: painted ? new Uint8Array(indices.length / 3) : null }
}

/** Cut `piece` in two by the plane through `origin` square to `normal`, and
 *  put the connectors in. Throws, in words, when the piece is not closed or
 *  the plane misses it. */
export function cutByPlane(
  wasm: ManifoldToplevel,
  piece: PieceMesh,
  origin: Vec3,
  normal: Vec3,
  connectors: Connectors | null,
  capLabel: number | 'around',
  flex: Flex | null = null,
  held: readonly JointRing[] = [],
): CutResult {
  const made: Manifold[] = []
  try {
    const { solid, id } = solidOf(wasm, piece, made)
    const len = Math.hypot(normal[0], normal[1], normal[2])
    const n: Vec3 = [normal[0] / len, normal[1] / len, normal[2] / len]
    const offset = n[0] * origin[0] + n[1] * origin[1] + n[2] * origin[2]
    const [plus, minus] = solid.splitByPlane(n, offset)
    made.push(plus, minus)
    if (plus.isEmpty() || minus.isEmpty()) throw new MessageError(msg('assemble.plane.error.misses'))
    if (flex) {
      const face = planeFace(piece.positions, piece.indices, origin, n)
      const points: number[] = []
      for (const loop of face.loops) for (let i = 0; i < loop.length; i += 2) points.push(...facePoint(face, loop[i], loop[i + 1]))
      const done = flexJoint(wasm, solid, plus, minus, flex, points, made)
      return finish(wasm, done.plus, done.minus, id, piece.labels, null, capLabel, held, done.rings, made)
    }
    return finish(wasm, plus, minus, id, piece.labels, connectors, capLabel, held, null, made)
  } finally {
    for (const x of made) x.delete()
  }
}

/** Cut `piece` along a ring of its vertices (see ringCut) and put the
 *  connectors in. The ring's + side is the one its edges run forward on. A
 *  ring cut with no connectors needs no solid: it works on an open piece as
 *  well. Only where the surface runs past the ring through a tunnel does it
 *  take one: SidesJoined is thrown then when there is no `wasm`. */
export function cutByRing(
  wasm: ManifoldToplevel | null,
  piece: PieceMesh,
  ring: readonly number[],
  connectors: Connectors | null,
  capLabel: number | 'around',
  flex: Flex | null = null,
  held: readonly JointRing[] = [],
): CutResult {
  let split: RingSplit
  try {
    split = splitByRing(piece, ring, capLabel)
  } catch (error) {
    if (!(error instanceof SidesJoined) || !wasm || openEdges(piece.indices, piece.positions.length / 3) > 0) throw error
    return cutThrough(wasm, piece, ring, connectors, capLabel, flex, held)
  }
  const joined = flex !== null || held.length > 0 || (connectors !== null && connectors.points.length > 0)
  if (!joined || !wasm) return { plus: split.forward, minus: split.backward, dowels: [], breaksOut: [], rings: null, held: [] }
  const made: Manifold[] = []
  try {
    const { solid: plus, id: plusId } = solidOf(wasm, split.forward, made)
    const { solid: minus, id: minusId } = solidOf(wasm, split.backward, made)
    // The cap bows where the ring does not lie flat: each connector is set
    // on the cap itself, so it reaches as deep into either piece as asked.
    const points = (connectors?.points ?? []).map((p) => ontoCap(p, connectors!.axis, split.capPositions, split.cap.triangles))
    const flexed = flex ? flexJoint(wasm, solidOf(wasm, piece, made).solid, plus, minus, flex, split.capPositions, made) : null
    const done = flexed
      ? { ...flexed, dowels: [], breaksOut: [] }
      : connectors && points.length > 0
        ? connect(wasm, plus, minus, { ...connectors, points }, made)
        : { plus, minus, dowels: [], breaksOut: [] }
    return {
      rings: flexed?.rings ?? null,
      held: sidesOf(wasm, done.plus, done.minus, held, made),
      plus: pieceOf(done.plus, plusId, split.forward.labels, capLabel),
      minus: pieceOf(done.minus, minusId, split.backward.labels, capLabel),
      dowels: done.dowels.map((d) => dowelPiece(d, piece.labels !== null)),
      breaksOut: done.breaksOut,
    }
  } finally {
    for (const x of made) x.delete()
  }
}

/** A sheet's thickness, and how far it stands out past the ring, as shares of
 *  the ring's mean step, or of a millimetre where that is longer. The least
 *  that parts the piece is taken: more than a little is needed where the ring
 *  slips through a hole in a thin wall — a trouser leg's — and runs behind it
 *  for a way, leaving a strip of the wall outside it. Never so far that it
 *  cuts into another part beside the one the ring is round. */
const SHEET = 0.02
const SHEET_OUT = [0.1, 1, 2, 3, 5]
/** A part of the piece with more than this share of the sheet's face on both
 *  of its sides joins them, and no more than it may be cut beside the ring.
 *  Less is a nick, where the sheet's edge ends inside
 *  what it stands out into. */
const NICK = 0.1

/** Cut `piece` along a ring its surface runs past, through a tunnel from one
 *  side to the other: as a solid, by a sheet spanning the ring, too thin to
 *  show. Throws SidesJoined when the two sides hold together elsewhere. */
function cutThrough(
  wasm: ManifoldToplevel,
  piece: PieceMesh,
  ring: readonly number[],
  connectors: Connectors | null,
  capLabel: number | 'around',
  flex: Flex | null,
  held: readonly JointRing[],
): CutResult {
  const made: Manifold[] = []
  try {
    const { solid, id } = solidOf(wasm, piece, made)
    const cap = ringCap(piece.positions, ring)
    const at = new Float32Array(ring.length * 3)
    ring.forEach((v, i) => at.set(piece.positions.subarray(v * 3, v * 3 + 3), i * 3))
    let sides: { plus: Manifold; minus: Manifold } | null = null
    for (const out of SHEET_OUT) sides ??= partBySheet(wasm, solid, id, at, cap, out, made)
    if (!sides) throw new SidesJoined()
    if (flex) {
      const done = flexJoint(wasm, solid, sides.plus, sides.minus, flex, at, made)
      return finish(wasm, done.plus, done.minus, id, piece.labels, null, capLabel, held, done.rings, made)
    }
    const placed = connectors && { ...connectors, points: connectors.points.map((p) => ontoCap(p, connectors.axis, at, cap.triangles)) }
    return finish(wasm, sides.plus, sides.minus, id, piece.labels, placed, capLabel, held, null, made)
  } finally {
    for (const x of made) x.delete()
  }
}

/** The two sides of the sheet spanning a ring, its points `at`: the + side is
 *  the one the ring winds round anticlockwise. Null when one part of the
 *  piece lies on both. */
function partBySheet(wasm: ManifoldToplevel, solid: Manifold, id: number, at: Float32Array, cap: RingCap, out: number, made: Manifold[]): { plus: Manifold; minus: Manifold } | null {
  const m = at.length / 3
  const n = cap.normal
  let length = 0
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    length += Math.hypot(at[j * 3] - at[i * 3], at[j * 3 + 1] - at[i * 3 + 1], at[j * 3 + 2] - at[i * 3 + 2])
  }
  const step = Math.min(1, length / m)
  // Which way is out of the ring in its plane, at each of its points.
  const outward = Array.from({ length: m }, (_, i): Vec3 => {
    const a = ((i + m - 1) % m) * 3, b = ((i + 1) % m) * 3
    const t: Vec3 = [at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2]]
    const o: Vec3 = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]
    const l = Math.hypot(...o) || 1
    return [o[0] / l, o[1] / l, o[2] / l]
  })
  /** The ring's point `i` moved out by `by` steps, on the sheet's upper side
   *  or its lower. */
  const edgeAt = (i: number, by: number, side: 1 | -1): Vec3 => {
    const p = (k: number) => at[i * 3 + k] + by * step * outward[i][k] + side * (SHEET / 2) * step * n[k]
    return [p(0), p(1), p(2)]
  }
  const points = new Float32Array(m * 6)
  for (let i = 0; i < m; i++) {
    points.set(edgeAt(i, SHEET_OUT[0], 1), i * 3)
    points.set(edgeAt(i, SHEET_OUT[0], -1), (m + i) * 3)
  }
  const tris: number[] = [...cap.triangles]
  for (let k = 0; k < cap.triangles.length; k += 3) tris.push(m + cap.triangles[k], m + cap.triangles[k + 2], m + cap.triangles[k + 1])
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    tris.push(m + i, m + j, j, m + i, j, i)
  }
  let sheet = solidOf(wasm, { positions: points, indices: Uint32Array.from(tris), labels: null }, made).solid
  if (out > SHEET_OUT[0]) {
    // Further out, plate by plate: where the ring bends in they overlap.
    const plates = Array.from({ length: m }, (_, i) => {
      const j = (i + 1) % m
      return wasm.Manifold.hull([0, out].flatMap((by) => [edgeAt(i, by, 1), edgeAt(i, by, -1), edgeAt(j, by, 1), edgeAt(j, by, -1)]))
    })
    made.push(...plates)
    const core = sheet
    sheet = wasm.Manifold.union([core, ...plates])
    const taken = solid.intersect(sheet)
    const bits = taken.decompose()
    const shared = bits.map((b) => b.intersect(core))
    made.push(sheet, taken, ...bits, ...shared)
    // What it cuts apart from the ring's own: a scrap of the same wall, or
    // the edge of another part. More is too far out.
    const beside = bits.reduce((sum, b, i) => sum + (shared[i].isEmpty() ? b.volume() : 0), 0)
    if (beside > NICK * taken.volume()) return null
  }
  const cut = solid.subtract(sheet)
  made.push(cut)
  const parts = cut.decompose()
  made.push(...parts)

  // A part under whose face the sheet lay is on the + side, one it lay over
  // on the −.
  const faced = parts.map((part) => {
    const { above, below } = sheetFaces(part, id, n)
    return { part, above, below }
  })
  const whole = faced.reduce((sum, p) => sum + p.above, 0)
  const plus: Manifold[] = []
  const minus: Manifold[] = []
  const loose: Manifold[] = []
  for (const { part, above, below } of faced) {
    if (Math.min(above, below) > NICK * whole) return null
    ;(above > below ? plus : below > above ? minus : loose).push(part)
  }
  if (plus.length === 0 || minus.length === 0) return null
  // A shell the sheet never touched stays with the larger side.
  const volume = (xs: Manifold[]) => xs.reduce((sum, x) => sum + x.volume(), 0)
  ;(volume(plus) >= volume(minus) ? plus : minus).push(...loose)
  const oneOf = (xs: Manifold[]): Manifold => {
    if (xs.length === 1) return xs[0]
    const all = wasm.Manifold.compose(xs)
    made.push(all)
    return all
  }
  return { plus: oneOf(plus), minus: oneOf(minus) }
}

/** The area of a part's faces that are not the piece's own, `id`: of those
 *  the sheet lay under, facing against `n`, and of those it lay over. */
function sheetFaces(part: Manifold, id: number, n: Vec3): { above: number; below: number } {
  const mesh = part.getMesh()
  const p = mesh.vertProperties
  let above = 0
  let below = 0
  for (let r = 0; r < mesh.runOriginalID.length; r++) {
    if (mesh.runOriginalID[r] === id) continue
    for (let k = mesh.runIndex[r]; k < mesh.runIndex[r + 1]; k += 3) {
      const [a, b, c] = [0, 1, 2].map((e) => mesh.triVerts[k + e] * mesh.numProp)
      const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
      const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
      const area = ((u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2]) / 2
      if (area < 0) above -= area
      else below += area
    }
  }
  return { above, below }
}

/** Where the line through `p` along `axis` meets the cap — the nearest
 *  crossing to p — or p itself where it misses. */
export function ontoCap(p: Vec3, axis: Vec3, points: Float32Array, triangles: readonly number[]): Vec3 {
  let best = Infinity
  for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k] * 3, b = triangles[k + 1] * 3, c = triangles[k + 2] * 3
    const e1: Vec3 = [points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]]
    const e2: Vec3 = [points[c] - points[a], points[c + 1] - points[a + 1], points[c + 2] - points[a + 2]]
    const q: Vec3 = [axis[1] * e2[2] - axis[2] * e2[1], axis[2] * e2[0] - axis[0] * e2[2], axis[0] * e2[1] - axis[1] * e2[0]]
    const det = e1[0] * q[0] + e1[1] * q[1] + e1[2] * q[2]
    if (Math.abs(det) < 1e-12) continue
    const s: Vec3 = [p[0] - points[a], p[1] - points[a + 1], p[2] - points[a + 2]]
    const u = (s[0] * q[0] + s[1] * q[1] + s[2] * q[2]) / det
    if (u < 0 || u > 1) continue
    const r: Vec3 = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]]
    const v = (axis[0] * r[0] + axis[1] * r[1] + axis[2] * r[2]) / det
    if (v < 0 || u + v > 1) continue
    const t = (e2[0] * r[0] + e2[1] * r[1] + e2[2] * r[2]) / det
    if (Math.abs(t) < Math.abs(best)) best = t
  }
  return Number.isFinite(best) ? [p[0] + best * axis[0], p[1] + best * axis[1], p[2] + best * axis[2]] : p
}

function finish(
  wasm: ManifoldToplevel,
  plus: Manifold,
  minus: Manifold,
  id: number,
  labels: Uint8Array | null,
  connectors: Connectors | null,
  capLabel: number | 'around',
  held: readonly JointRing[],
  rings: CutResult['rings'],
  made: Manifold[],
): CutResult {
  const done = connectors && connectors.points.length > 0 ? connect(wasm, plus, minus, connectors, made) : { plus, minus, dowels: [], breaksOut: [] }
  return {
    plus: pieceOf(done.plus, id, labels, capLabel),
    minus: pieceOf(done.minus, id, labels, capLabel),
    dowels: done.dowels.map((d) => dowelPiece(d, labels !== null)),
    breaksOut: done.breaksOut,
    rings,
    held: sidesOf(wasm, done.plus, done.minus, held, made),
  }
}

/** Which side of a cut each ring of a joint made before went with. A cut that
 *  goes through one, or hollows it out, is refused: the joint would fall
 *  apart. */
function sidesOf(wasm: ManifoldToplevel, plus: Manifold, minus: Manifold, held: readonly JointRing[], made: Manifold[]): ('plus' | 'minus')[] {
  return held.map((ring) => {
    if (holdsRing(wasm, plus, ring, made)) return 'plus'
    if (holdsRing(wasm, minus, ring, made)) return 'minus'
    throw new MessageError(msg('assemble.flex.error.cutsJoint'))
  })
}
