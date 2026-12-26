// SPDX-License-Identifier: AGPL-3.0-only
// What the Assemble panel's buttons do: take the model in as one piece, make
// the cut in hand with its connectors, and save the pieces.

import type { PluginHost } from '../../../src/plugins/api'
import { offeredPaint } from '../../../src/app/surfacePaint'
import { exportStem, runExport, saveBuilt, type BuiltFile } from '../../../src/app/exports'
import { buildMeshFile } from '../../../src/core/exportMesh'
import { buildPainted3mf, type PaintedPart } from '../../../src/core/painted3mf'
import { useDeviation } from '../../../src/state/deviationStore'
import { useStore } from '../../../src/state/store'
import { language, MessageError, say } from '../../../src/i18n'
import type { Vec3 } from '../../../src/core/types'
import { faceRegions, insideFace } from '../core/cutFace'
import type { Connectors } from '../core/cutSolid'
import { ASSEMBLE, type CutReply, type CutRequest } from '../core/protocol'
import { PIECE_TINTS, useAssemble, type Piece } from '../state/assembleStore'
import { msg } from '../words'
import { commitPieces } from './assembleHistory'
import { jointName, linkedGroups, merged } from '../core/linked'
import type { Flex, JointRing } from '../core/flexJoint'
import { footOf, scaledPiece, SCALE_RANGE } from '../core/scalePieces'
import { boxOf, boxOfAll, connectorPoints, faceInHand, flexGapInHand, flexInHand, planeInHand, ringInHand, sameShape, selectedPiece } from './cutInHand'

/** The model taken in as the one piece to cut: the scan as Colourise painted
 *  it or Rig posed it, when they did, else the scan bare. */
export function startFromModel(host: PluginHost): void {
  const store = useStore.getState()
  const scan = host.sceneRef.current?.scanMesh()
  if (!scan || !store.fileName) return
  const paint = offeredPaint()
  const surface = paint?.surface() ?? null
  // A posed model that was never painted has no colours to name.
  const painted = paint !== null && paint.palette.length > 0
  const mesh = surface
    ? { positions: new Float32Array(surface.positions), indices: surface.indices.slice(), labels: painted ? surface.labels.slice() : null }
    : { positions: new Float32Array(scan.positions), indices: scan.indices.slice(), labels: null }
  const name = store.fileName.replace(/\.[^.]+$/, '')
  // Taken in again, it is made as large as it was.
  const { scale } = useAssemble.getState()
  let piece: Piece = { id: 1, name, mesh, tint: 0, dowel: false, rings: [] }
  if (scale !== 1) piece = scaledPiece(piece, scale, footOf(boxOf(mesh)))
  commitPieces(
    msg('assemble.history.start'),
    { pieces: [piece], nextId: 2, palette: painted ? paint.palette : null, bare: paint?.bare ?? '#8b9099', paintVersion: paint?.version ?? null, scale },
    1,
  )
}

/** Make the model `scale` times as large as it was loaded, every piece alike:
 *  one step of the history. The cut in hand stays, in the same place on the
 *  model; the sizes of its connectors stay as they are set. */
export function scaleTo(scale: number): void {
  const s = useAssemble.getState()
  const to = Math.min(SCALE_RANGE.max, Math.max(SCALE_RANGE.min, scale))
  const f = to / s.scale
  if (s.busy || s.pieces.length === 0 || !Number.isFinite(f) || Math.abs(f - 1) < 1e-9) return
  const foot = footOf(boxOfAll(s.pieces))
  const pieces = s.pieces.map((p) => {
    const made = scaledPiece(p, f, foot)
    sameShape(p.mesh, made.mesh, f, foot)
    return made
  })
  const { tool, ringStops, ringClosed, placing } = s
  const cut = { tool, ringStops, ringClosed, placing, planeShift: s.planeShift * f, connectors: s.connectors.map((c) => ({ x: c.x * f, y: c.y * f })) }
  commitPieces(msg('assemble.history.scale', { n: percentText(to) }), { pieces, nextId: s.nextId, palette: s.palette, bare: s.bare, paintVersion: s.paintVersion, scale: to }, s.selected)
  useAssemble.setState({ ...cut, notice: null })
}

/** A scale as the panel writes it, in per cent. */
export const percentOf = (scale: number): number => Math.round(scale * 10000) / 100
const percentText = (scale: number) => String(percentOf(scale))

/** Whether the pieces were made from paint older than what is on offer now,
 *  or before there was any. */
export function paintIsNewer(): boolean {
  const offer = offeredPaint()
  const s = useAssemble.getState()
  return s.pieces.length > 0 && offer !== null && offer.version !== s.paintVersion
}

/** Whether the model stands as it was taken in, nothing cut yet. */
export const uncut = (): boolean => useAssemble.getState().pieces.length === 1 && useAssemble.getState().nextId === 2

/** The connectors placed on the face, as the cut makes them — those that
 *  lie off the face left out. */
function connectorsInHand(axis: Vec3): Connectors | null {
  const s = useAssemble.getState()
  const face = faceInHand()
  if (!face || s.connKind === 'flex' || s.connectors.length === 0) return null
  const inside = s.connectors.filter((c) => insideFace(face, c.x, c.y))
  if (inside.length === 0) return null
  const all = connectorPoints(face)
  const points = s.connectors.flatMap((c, i) => (insideFace(face, c.x, c.y) ? [all[i]] : []))
  return {
    kind: s.connKind,
    shape: s.connShape,
    size: s.connSize,
    depth: s.connDepth,
    clearance: s.connClearance,
    pegOnPlus: s.pegOnPlus,
    points,
    axis,
  }
}

/** The flexible joint in hand, as the cut makes it. */
function flexJointInHand(axis: Vec3): Flex | null {
  const s = useAssemble.getState()
  return s.connKind === 'flex' ? { tries: flexInHand(), gap: flexGapInHand(), bend: s.flexBend, axis } : null
}

/** A connector in the middle of each area of the face that has room for
 *  one, the hole and a wall round it. */
export function connectorsInEachArea(): void {
  const s = useAssemble.getState()
  const face = faceInHand()
  if (!face) return
  const need = (s.connSize + 2 * s.connClearance) / 2 + Math.max(0.8, s.connSize * 0.25)
  const fresh = faceRegions(face)
    .filter((r) => r.room >= need)
    .filter((r) => !s.connectors.some((c) => Math.hypot(c.x - r.x, c.y - r.y) < s.connSize))
    .map((r) => ({ x: r.x, y: r.y }))
  if (fresh.length === 0) {
    useAssemble.setState({ notice: { text: msg('assemble.connect.noRoom'), bad: true } })
    return
  }
  s.addConnectors(fresh)
}

const pieceName = (n: number) => say(language(), msg('assemble.piece.name', { n }))
const dowelName = (n: number) => say(language(), msg('assemble.piece.dowel', { n }))

/** Make the cut in hand: the selected piece replaced by its two pieces, and
 *  a dowel for each dowel connector. One step of the history. */
export async function makeCut(host: PluginHost): Promise<void> {
  const s = useAssemble.getState()
  const piece = selectedPiece()
  const client = host.clientRef.current
  if (!piece || !client || s.busy || !s.tool) return
  let req: CutRequest
  const held: JointRing[] = piece.rings.map(({ at, axis, R, r, rod }) => ({ at, axis, R, r, ...(rod ? { rod } : {}) }))
  const capLabel = s.palette ? s.capColour : 'around'
  if (s.tool === 'plane') {
    const plane = planeInHand()
    if (!plane || !faceInHand()) return
    req = { how: 'plane', piece: piece.mesh, origin: plane.origin, normal: plane.normal, connectors: connectorsInHand(plane.normal), capLabel, flex: flexJointInHand(plane.normal), held }
  } else {
    const ring = ringInHand()
    if (!ring?.closed || !ring.cap) return
    req = { how: 'ring', piece: piece.mesh, ring: ring.path, connectors: connectorsInHand(ring.cap.normal), capLabel, flex: flexJointInHand(ring.cap.normal), held }
  }
  useAssemble.setState({ busy: true, notice: null })
  let reply: CutReply
  try {
    reply = await client.pluginCall<CutReply>(ASSEMBLE, 'cut', req)
  } catch (e) {
    useAssemble.setState({
      busy: false,
      notice: { text: e instanceof MessageError ? e.words : msg('assemble.error.failed', { why: e instanceof Error ? e.message : String(e) }), bad: true },
    })
    return
  } finally {
    useAssemble.setState({ busy: false })
  }
  const now = useAssemble.getState()
  // The pieces as they stand now — the history may have moved meanwhile.
  if (!now.pieces.some((p) => p.id === piece.id)) return
  let nextId = now.nextId
  const at = now.pieces.findIndex((p) => p.id === piece.id)
  const usedTints = new Set(now.pieces.map((p) => p.tint))
  const freeTint = () => {
    for (let k = 0; k < PIECE_TINTS.length; k++) {
      if (!usedTints.has(k)) {
        usedTints.add(k)
        return k
      }
    }
    return nextId % PIECE_TINTS.length
  }
  // Each ring the piece had goes with the side it is on; a new joint gives
  // one to each, under the new piece's number.
  const joint = nextId
  const ringsOf = (side: 'plus' | 'minus') => [
    ...piece.rings.filter((_, i) => reply.held[i] === side),
    ...(reply.rings ? [{ joint, ...reply.rings[side] }] : []),
  ]
  // The − side keeps the piece's name and colour; the + side is new.
  const minus: Piece = { ...piece, mesh: reply.minus, rings: ringsOf('minus') }
  const plus: Piece = { id: nextId, name: pieceName(nextId), mesh: reply.plus, tint: freeTint(), dowel: false, rings: ringsOf('plus') }
  nextId++
  const dowels: Piece[] = reply.dowels.map((mesh, i) => ({ id: nextId + i, name: dowelName(countDowels(now.pieces) + i + 1), mesh, tint: 0, dowel: true, rings: [] }))
  nextId += dowels.length
  const pieces = [...now.pieces.slice(0, at), minus, plus, ...now.pieces.slice(at + 1), ...dowels]
  commitPieces(msg(s.tool === 'plane' ? 'assemble.history.plane' : 'assemble.history.ring'), { pieces, nextId, palette: now.palette, bare: now.bare, paintVersion: now.paintVersion, scale: now.scale }, plus.id)
  const placed = req.connectors?.points.length ?? 0
  useAssemble.setState({
    notice:
      reply.breaksOut.length > 0
        ? { text: msg('assemble.cut.breaksOut', { n: reply.breaksOut.length, list: reply.breaksOut.join(', ') }), bad: true }
        : reply.rings
          ? { text: msg('assemble.cut.done.flex'), bad: false }
          : { text: placed === 0 ? msg('assemble.cut.done.none') : msg('assemble.cut.done', { n: placed }), bad: false },
  })
}

const countDowels = (pieces: readonly Piece[]) => pieces.filter((p) => p.dowel).length

/** Lay the pieces apart in a row along X, a few millimetres between each,
 *  the way a slicer's plate wants them. Pieces linked by flexible joints are
 *  printed in place: they go as one object, each where it is. */
function laidOut(pieces: readonly Piece[]): PaintedPart[] {
  let x = 0
  const gap = 5
  return linkedGroups(pieces).map((group, i) => {
    const mesh = merged(group.map((p) => p.mesh))
    const { min, max } = boxOf(mesh)
    const offset: [number, number, number] = i === 0 ? [0, 0, 0] : [x - min[0], 0, 0]
    if (i === 0) x = max[0] + gap
    else x += max[0] - min[0] + gap
    return { name: jointName(group), mesh, offset }
  })
}

/** Every piece as one 3MF, an object each, in their colours. */
export function buildAllPieces(): BuiltFile | null {
  const s = useAssemble.getState()
  if (s.pieces.length === 0) return null
  const stem = exportStem()
  const transform = useDeviation.getState().align?.transform ?? null
  // i18n-ok: the title written into the file
  const title = `3dPPP pieces - ${stem}`
  const file = buildPainted3mf(laidOut(s.pieces), s.palette, s.bare, transform, title)
  const name = `${stem}-pieces.3mf`
  return {
    name,
    mimeType: 'model/3mf',
    bytes: file.bytes,
    status: msg('assemble.export.done', { file: name, n: s.pieces.length }),
  }
}

export const exportAllPieces = () => runExport(async () => saveBuilt(buildAllPieces()))

/** One piece as an STL, in its place in the model — with those linked to it
 *  by flexible joints, as it cannot be printed without them. */
export function exportPiece(id: number): Promise<void> {
  return runExport(async () => {
    const group = linkedGroups(useAssemble.getState().pieces).find((g) => g.some((p) => p.id === id))
    if (!group) return
    const piece = { name: jointName(group), mesh: merged(group.map((p) => p.mesh)) }
    const transform = useDeviation.getState().align?.transform ?? null
    const file = buildMeshFile('stl', [{ name: piece.name, positions: piece.mesh.positions, indices: piece.mesh.indices }], transform, piece.name)
    if (!file) return
    const safe = piece.name.replace(/[^\w.-]+/g, '_')
    const name = `${exportStem()}-${safe}.stl`
    saveBuilt({ name, mimeType: file.mimeType, bytes: file.bytes, status: msg('assemble.export.one', { file: name }) })
  })
}

/** Throw the pieces away and take the model in again, as one step: an undo
 *  brings the pieces back. */
export function startAgain(host: PluginHost): void {
  startFromModel(host)
}
