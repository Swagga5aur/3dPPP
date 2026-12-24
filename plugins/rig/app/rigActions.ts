// SPDX-License-Identifier: AGPL-3.0-only
// What the Rig panel's buttons and the viewport's clicks and drags do: take
// the model in, place and move joints, pose it, and hand the pose on.

import type { PluginHost } from '../../../src/plugins/api'
import type { Message, Words } from '../../../src/i18n'
import { exportStem, runExport, saveBuilt, type BuiltFile } from '../../../src/app/exports'
import { offeredPaint, offerPaint, useSurfacePaint, type OfferedPaint } from '../../../src/app/surfacePaint'
import { buildPainted3mf } from '../../../src/core/painted3mf'
import type { Vec3 } from '../../../src/core/types'
import { language, MessageError, msg as appMsg, say } from '../../../src/i18n'
import { plugins } from '../../../src/plugins/registry'
import { useDeviation } from '../../../src/state/deviationStore'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import type { Binding } from '../core/bind'
import type { Clashes } from '../core/clash'
import { fixedVertices, held, stillness, type Hold } from '../core/fixed'
import { aloneWith, bend, boneGroups, skinWeights, type Skin } from '../core/skin'
import { DEFAULT_STIFF, fromAngles, jointOf, MAX_JOINTS, movesOf, NO_TURN, type Joint, type Pose, type Quat } from '../core/skeleton'
import { pairOf, placedBoth, posedBoth, withoutJoints, type Sides } from '../core/mirror'
import type { PaintSnapshot } from '../../../src/paint/trianglePaint'
import { isPosed, labelFor, placesKey, useRig, type Bound, type RigMesh } from '../state/rigStore'
import { msg } from '../words'
import { RIG, type BindRequest, type ClashRequest, type SidesRequest, type SuggestRequest } from '../core/protocol'
import type { Suggestion } from '../core/suggest'
import type { WingKind, WingsFound } from '../core/wings'
import { rigStep } from './rigHistory'

/** The paint the model is taken in with: any but the pose this workspace
 *  lends itself. */
export function paintToTake(bySource = useSurfacePaint.getState().bySource): OfferedPaint | null {
  const others = { ...bySource }
  delete others[RIG]
  return offeredPaint(others)
}

/** The model taken in: the scan as Colourise painted it, or bare. */
export function takeModel(host: PluginHost): void {
  const scan = host.sceneRef.current?.scanMesh()
  if (!scan) return
  const paint = paintToTake()
  const surface = paint?.surface() ?? null
  // What stays still is painted on the scan's own triangles: kept when only
  // the colours are others, and put back where it was painted on these.
  let { area, fixed } = useRig.getState()
  if (!area) {
    area = new TrianglePaint(new Float32Array(scan.positions), scan.indices.slice())
    if (fixed && !area.restore(fixed)) fixed = null
  }
  useRig.setState({
    area,
    fixed,
    restored: useRig.getState().restored + 1,
    mesh: surface
      ? { positions: new Float32Array(surface.positions), indices: surface.indices.slice(), labels: surface.labels.slice() }
      : { positions: new Float32Array(scan.positions), indices: scan.indices.slice(), labels: null },
    palette: paint?.palette ?? null,
    bare: paint?.bare ?? '#8b9099',
    paintVersion: paint?.version ?? null,
    bound: null,
    clashes: null,
  })
}

// ---- The skeleton ---------------------------------------------------------------

/** The plane between the sides while both are worked on at once. */
export function sidesNow(): Sides | null {
  const { mirror, sides } = useRig.getState()
  return mirror ? sides : null
}

/** Work on both sides at once, or on one; the plane between them is looked
 *  for the first time it is asked for. */
export async function setMirror(host: PluginHost, on: boolean): Promise<void> {
  const { mesh, sides } = useRig.getState()
  const client = host.clientRef.current
  if (!on || sides) return useRig.setState({ mirror: on, notice: null })
  if (!mesh || !client) return
  let found: Sides | null = null
  try {
    const req: SidesRequest = { positions: mesh.positions, indices: mesh.indices }
    found = await client.pluginCall<Sides | null>(RIG, 'sides', req)
  } catch {
    // Said below: there is no plane to work with.
  }
  if (useRig.getState().mesh !== mesh) return
  useRig.setState(found ? { mirror: true, sides: found, notice: null } : { notice: { text: msg('rig.mirror.none'), bad: true } })
}

/** A pose come from `was`, its new turns made on the other side as well when
 *  both are worked on. */
export function withOther(joints: readonly Joint[], was: Pose, next: Pose): Pose {
  const sides = sidesNow()
  return sides ? posedBoth(joints, sides, was, next) : next
}

/** A joint placed, its bone from the one in hand. */
export function addJoint(at: Vec3): void {
  const { joints, nextId, selected } = useRig.getState()
  const parent = joints.length === 0 ? null : (jointOf(joints, selected)?.id ?? joints.at(-1)!.id)
  const one: Joint = { id: nextId, parent, at, stiff: DEFAULT_STIFF }, sides = sidesNow()
  const fresh = sides ? placedBoth(joints, sides, one) : [one]
  if (joints.length + fresh.length > MAX_JOINTS) {
    useRig.setState({ notice: { text: msg('rig.build.full', { n: MAX_JOINTS }), bad: true } })
    return
  }
  rigStep(msg('rig.history.add'), { joints: [...joints, ...fresh], nextId: nextId + fresh.length, selected: nextId })
}

export function removeJoint(id: number): void {
  const { joints, pose, owners } = useRig.getState()
  const gone = jointOf(joints, id)
  if (!gone) return
  const ids = pairOf(joints, sidesNow(), id)
  const left = withoutJoints(joints, ids)
  const kept = Object.fromEntries(Object.entries(pose).filter(([k]) => !ids.includes(Number(k))))
  // What was painted to go with it goes with the one before it.
  const now = owners.some((o) => ids.includes(o)) ? owners.map((o) => (ids.includes(o) ? (jointOf(joints, o)?.parent ?? 0) : o)) : owners
  rigStep(msg('rig.history.remove'), { joints: left, pose: kept, owners: now, selected: gone.parent ?? left[0]?.id ?? null })
}

/** A joint put in the middle of the bone that leads to `id`. */
export function splitBone(id: number): void {
  const { joints, nextId } = useRig.getState()
  // The one in hand first, and its like on the other side.
  const ends = pairOf(joints, sidesNow(), id).map((e) => jointOf(joints, e)!)
  if (!ends[0] || ends.some((e) => e.parent === null) || joints.length + ends.length > MAX_JOINTS) return
  const fresh = ends.map((end, i): Joint => {
    const from = jointOf(joints, end.parent)!
    return { id: nextId + i, parent: from.id, at: end.at.map((x, k) => (x + from.at[k]) / 2) as Vec3, stiff: DEFAULT_STIFF }
  })
  const to = new Map(ends.map((e, i) => [e.id, nextId + i]))
  rigStep(msg('rig.history.split'), { joints: [...joints.map((j) => (to.has(j.id) ? { ...j, parent: to.get(j.id)! } : j)), ...fresh], nextId: nextId + fresh.length, selected: nextId })
}

/** Another skeleton in the place of this one, or none. What was painted to go
 *  with a joint of this one has nothing left to go with, and is taken off. */
function replaceSkeleton(action: Words, joints: readonly Joint[], nextId: number): void {
  const { area, fixed, owners, restored } = useRig.getState()
  const off = area && fixed && owners.some((o) => o !== 0)
  if (off) area.relabel([0, ...owners.map((o) => (o === 0 ? 1 : 0))])
  rigStep(action, { joints, nextId, pose: {}, selected: joints[0]?.id ?? null, owners: [0], fixed: off ? (area.painted ? area.snapshot() : null) : fixed })
  if (off) useRig.setState({ restored: restored + 1 })
}

export function clearSkeleton(): void {
  replaceSkeleton(msg('rig.history.clear'), [], useRig.getState().nextId)
  useRig.setState({ limbs: null })
}

/** The scan's own surface: a model cut finer along its colours has the same
 *  shape, and its first vertices are the scan's. What the parts are painted on
 *  and what the skeleton is found in must be the same. */
function shapeNow(): SidesRequest | null {
  const { mesh, area } = useRig.getState()
  return mesh && area && { positions: mesh.positions.slice(0, area.vertexPositions().length), indices: area.indices }
}

/** The first step of a suggestion: the parts that look like wings are shown,
 *  for the user to say what they are. With none, straight to the skeleton. */
export async function suggestWithWings(host: PluginHost): Promise<void> {
  const { mesh, busy } = useRig.getState()
  const client = host.clientRef.current, shape = shapeNow()
  if (!mesh || !shape || !client || busy) return
  useRig.setState({ busy: true, notice: null, asking: null })
  let found: WingsFound | null = null
  try {
    found = await client.pluginCall<WingsFound>(RIG, 'wings', shape)
  } catch {
    // Then the skeleton is suggested without: it says itself what fails.
  } finally {
    useRig.setState({ busy: false })
  }
  if (useRig.getState().mesh !== mesh) return
  if (!found || found.guess.length === 0) {
    useRig.setState({ kinds: [] })
    return suggestJoints(host)
  }
  const { at, guess } = found, { indices } = shape
  const asking = new TrianglePaint(shape.positions, indices)
  const of: number[][] = guess.map(() => [])
  for (let t = 0; t < indices.length; t += 3) {
    const a = at[indices[t]], b = at[indices[t + 1]], c = at[indices[t + 2]]
    if (a > 0 && (a === b || a === c)) of[a - 1].push(t / 3)
    else if (b > 0 && b === c) of[b - 1].push(t / 3)
  }
  of.forEach((tris, i) => asking.setTriangles(tris, i + 1))
  useRig.setState({ asking, wings: guess, mode: 'build' })
}

/** The parts are what they were said to be. */
export async function answerWings(host: PluginHost): Promise<void> {
  useRig.setState({ asking: null, kinds: useRig.getState().wings })
  await suggestJoints(host)
}

export const setWing = (part: number, kind: WingKind): void => useRig.setState({ wings: useRig.getState().wings.map((k, i) => (i === part ? kind : k)) })

/** A part clicked on the model goes to its next kind; false off them all. */
export function clickWing(tri: number | null): boolean {
  const { asking, wings } = useRig.getState()
  const label = tri === null ? 0 : asking?.node(tri)
  if (typeof label !== 'number' || label === 0) return false
  setWing(label - 1, WING_KINDS[(WING_KINDS.indexOf(wings[label - 1]) + 1) % WING_KINDS.length])
  return true
}
export const WING_KINDS: readonly WingKind[] = ['wing', 'limbs', 'none']

/** The colours the parts are shown in, told apart from each other. */
export const WING_COLOURS = ['#ff3b6b', '#2d7dff', '#ffb000', '#00b894', '#a855f7', '#ff7a1a', '#00c2ff', '#9acd32']

/** A skeleton found from the model's shape, with as many limbs as asked for,
 *  or, with null, as many as stand out. */
export async function suggestJoints(host: PluginHost, limbs: number | null = null): Promise<void> {
  const { mesh, busy, kinds } = useRig.getState()
  const client = host.clientRef.current, shape = shapeNow()
  if (!mesh || !shape || !client || busy) return
  useRig.setState({ busy: true, notice: null })
  let found: Suggestion | null = null
  let why: Message | null = null
  try {
    const req: SuggestRequest = { ...shape, limbs, kinds }
    found = await client.pluginCall<Suggestion>(RIG, 'suggest', req)
  } catch (e) {
    why = e instanceof MessageError ? e.words : msg('rig.suggest.failed', { why: e instanceof Error ? e.message : String(e) })
  } finally {
    useRig.setState({ busy: false })
  }
  if (useRig.getState().mesh !== mesh) return
  if (!found || found.limbs === 0) {
    useRig.setState({ notice: { text: why ?? msg('rig.suggest.none'), bad: true } })
    return
  }
  const { nextId } = useRig.getState()
  const joints = found.joints.slice(0, MAX_JOINTS).map((j, i): Joint => ({ id: nextId + i, parent: j.parent === null ? null : nextId + j.parent, at: j.at, stiff: DEFAULT_STIFF }))
  replaceSkeleton(msg('rig.history.suggest'), joints, nextId + joints.length)
  useRig.setState({ limbs: found.limbs })
}

export function setStiff(id: number, stiff: number): void {
  const { joints } = useRig.getState(), ids = pairOf(joints, sidesNow(), id), to = Math.max(0, Math.min(1, stiff))
  rigStep(msg('rig.history.stiff'), { joints: joints.map((j) => (ids.includes(j.id) ? { ...j, stiff: to } : j)) })
}

// ---- What stays still -------------------------------------------------------------

/** A stroke, a fill or a part finished: one step of the history. */
export function commitFixed(erased: boolean): void {
  const { area, owners, paintFor, selected } = useRig.getState()
  if (!area) return
  const id = paintFor === 'joint' ? (selected ?? 0) : 0
  const now = erased || owners.includes(id) ? owners : [...owners, id]
  rigStep(msg(erased ? 'rig.history.unfix' : 'rig.history.fix'), { fixed: area.painted ? area.snapshot() : null, owners: now })
}

export function clearFixed(): void {
  const { area, restored } = useRig.getState()
  if (!area?.painted) return
  area.clear()
  rigStep(msg('rig.history.unfixAll'), { fixed: null })
  useRig.setState({ restored: restored + 1 })
}

/** The label painted with now. */
export function labelInHand(s = useRig.getState()): number {
  return labelFor(s.owners, s.paintFor === 'joint' ? (s.selected ?? 0) : 0)
}

/** The colour a joint's paint is shown in; 0 for what stays still. */
export function paintColour(id: number): string {
  if (id === 0) return '#a855f7'
  // Each a golden angle on from the last: no two near ones alike.
  const hue = (id * 137.508 + 20) % 360
  const at = (k: number) => {
    const x = (k + hue / 30) % 12
    return Math.round(255 * (0.52 - 0.4 * Math.max(-1, Math.min(x - 3, 9 - x, 1)))).toString(16).padStart(2, '0')
  }
  return `#${at(0)}${at(8)}${at(4)}`
}

export const setSoft = (soft: number): void => rigStep(msg('rig.history.soft'), { soft: Math.max(0, Math.min(1, soft)) })

let marked: { mesh: RigMesh; fixed: PaintSnapshot; at: Uint8Array } | null = null
let stilled: { at: Uint8Array; soft: number; still: Hold } | null = null

/** How firmly the paint holds each vertex; null when nothing is painted. */
function stillNow(): Hold | null {
  const { mesh, area, fixed, soft } = useRig.getState()
  if (!mesh || !area || !fixed) return null
  if (marked?.mesh !== mesh || marked.fixed !== fixed) marked = { mesh, fixed, at: fixedVertices(area, mesh.positions) }
  const { at } = marked
  if (stilled?.at !== at || stilled.soft !== soft) stilled = { at, soft, still: stillness(mesh.positions, mesh.indices, at, soft) }
  return stilled.still
}

// ---- The pose -------------------------------------------------------------------

export function setAngles(id: number, angles: Vec3): void {
  const { joints, pose } = useRig.getState()
  rigStep(msg('rig.history.turn'), { pose: withOther(joints, pose, { ...pose, [id]: fromAngles(angles) }) })
}

export function straighten(id: number): void {
  const { joints, pose: was } = useRig.getState()
  const { [id]: _, ...pose } = was
  rigStep(msg('rig.history.straighten'), { pose: withOther(joints, was, pose) })
}

export const resetPose = (): void => rigStep(msg('rig.history.reset'), { pose: {} })

/** Something dragged is drawn as it goes, and is one step once let go. */
export function drag(what: 'joint' | 'pose' | 'turn', phase: 'start' | 'move' | 'end' | 'cancel', change: { joints?: readonly Joint[]; pose?: Pose } | null): void {
  if (phase === 'start') {
    const { joints, pose } = useRig.getState()
    before = { joints, pose }
    return
  }
  if (!before) return
  if (phase === 'move') {
    if (change) useRig.setState({ ...change, clashes: null, notice: null })
    return
  }
  const { joints, pose } = useRig.getState()
  const was = before
  before = null
  if (joints === was.joints && pose === was.pose) return
  useRig.setState(was)
  if (phase === 'end') rigStep(msg(what === 'joint' ? 'rig.history.move' : what === 'turn' ? 'rig.history.turn' : 'rig.history.pose'), { joints, pose })
}
let before: { joints: readonly Joint[]; pose: Pose } | null = null
/** The skeleton and pose as the drag found them. */
export const dragFrom = () => before

// ---- The surface on the skeleton --------------------------------------------------

export function boundNow(s = useRig.getState()): Bound | null {
  return s.bound && s.bound.mesh === s.mesh && s.bound.key === placesKey(s.joints) ? s.bound : null
}

/** Measure the surface from the bones, in the worker. */
export async function bindSurface(host: PluginHost): Promise<void> {
  const { mesh, joints, busy } = useRig.getState()
  const client = host.clientRef.current
  const groups = boneGroups(joints)
  if (!mesh || !client || busy || groups.length === 0 || boundNow()) return
  const key = placesKey(joints)
  useRig.setState({ busy: true, notice: null })
  try {
    const req: BindRequest = { positions: mesh.positions, indices: mesh.indices, groups }
    const found = await client.pluginCall<Binding>(RIG, 'bind', req)
    // The model may have been replaced meanwhile.
    if (useRig.getState().mesh === mesh) useRig.setState({ bound: { ...found, mesh, key } })
  } catch (e) {
    useRig.setState({ mode: 'build', notice: { text: e instanceof MessageError ? e.words : msg('rig.error.failed', { why: e instanceof Error ? e.message : String(e) }), bad: true } })
  } finally {
    useRig.setState({ busy: false })
  }
}

let skinned: { bound: Bound; stiffs: string; skin: Skin } | null = null
let holding: { skin: Skin; still: Hold; owners: readonly number[]; out: Skin } | null = null

/** What each vertex follows, worked out again when a stiffness or what stays
 *  still changes. */
export function skinNow(): Skin | null {
  const bound = boundNow()
  if (!bound) return null
  const { joints } = useRig.getState()
  const stiffs = joints.map((j) => j.stiff).join()
  if (skinned?.bound !== bound || skinned.stiffs !== stiffs) skinned = { bound, stiffs, skin: skinWeights(bound, joints) }
  const { skin } = skinned, still = stillNow()
  if (!still) return skin
  const { owners } = useRig.getState()
  if (holding?.skin !== skin || holding.still !== still || holding.owners !== owners) {
    // A joint turns the bones that leave it; a tip has none, and goes with
    // the one before it.
    const columnOf = (id: number) => (id === 0 ? 0 : skin.joints.includes(id) ? skin.joints.indexOf(id) : skin.joints.indexOf(jointOf(joints, id)?.parent ?? -1))
    holding = { skin, still, owners, out: held(skin, still, [-1, ...owners.map(columnOf)]) }
  }
  return holding.out
}

/** The vertices as posed; the model's own while nothing is turned, or while
 *  the surface is not on the skeleton yet. */
export function posedPositions(): Float32Array | null {
  const { mesh, joints, pose } = useRig.getState()
  if (!mesh) return null
  const skin = isPosed(pose) ? skinNow() : null
  return skin ? bend(mesh.positions, skin, movesOf(joints, pose)) : mesh.positions
}

/** Look for places where the pose runs the surface into itself. */
export async function checkClashes(host: PluginHost): Promise<void> {
  const { mesh, pose, joints, fixed, soft, owners } = useRig.getState()
  const skin = skinNow(), client = host.clientRef.current
  if (!mesh || !skin || !client || !isPosed(pose)) return
  const req: ClashRequest = { rest: mesh.positions, posed: bend(mesh.positions, skin, movesOf(joints, pose)), indices: mesh.indices, alone: aloneWith(skin) }
  try {
    const { points, done } = await client.pluginCall<Clashes>(RIG, 'clash', req)
    const now = useRig.getState()
    // Looked at half, nothing found says nothing.
    if (now.pose === pose && now.joints === joints && now.mesh === mesh && now.fixed === fixed && now.soft === soft && now.owners === owners && (done || points.length > 0)) useRig.setState({ clashes: points })
  } catch {
    // Only a warning is lost.
  }
}

// ---- The pose out -----------------------------------------------------------------

export function buildPosed(): BuiltFile | null {
  const { mesh, palette, bare } = useRig.getState()
  const positions = posedPositions()
  if (!mesh || !positions) return null
  const stem = exportStem()
  // i18n-ok: the title written into the file
  const title = `3dPPP pose - ${stem}`
  const file = buildPainted3mf([{ name: stem, mesh: { ...mesh, positions }, offset: [0, 0, 0] }], palette, bare, useDeviation.getState().align?.transform ?? null, title)
  const name = `${stem}-posed.3mf`
  return { name, mimeType: 'model/3mf', bytes: file.bytes, status: msg('rig.export.done', { file: name, triangles: appMsg('number.count', { n: file.triangles }) }) }
}

export const exportPosed = () => runExport(async () => saveBuilt(buildPosed()))

const ASSEMBLE = 'assemble'
/** Whether the workspace that cuts models up is switched on. */
export const canCut = (): boolean => plugins().some((p) => p.workspace?.id === ASSEMBLE)

let lent = 0

/** Lend the model as it is posed now to the other workspaces, and go to the
 *  one that cuts it. */
export function cutPosed(): void {
  const { mesh, palette, bare } = useRig.getState()
  const positions = posedPositions()
  if (!mesh || !positions) return
  offerPaint(RIG, {
    source: say(language(), msg('rig.tab.label')),
    // Never the number of a paint's own offer.
    version: -++lent,
    reshaped: true,
    palette: palette ?? [],
    bare,
    surface: () => ({ positions, indices: mesh.indices, labels: mesh.labels ?? new Uint8Array(mesh.indices.length / 3) }),
  })
  useRig.setState({ lent: true })
  useShell.getState().setWorkspace(ASSEMBLE)
  useStore.getState().setStatus(msg('rig.cut.done'))
}

export function takeBack(): void {
  offerPaint(RIG, null)
  useRig.setState({ lent: false })
}

export const turnOf = (pose: Pose, id: number): Quat => pose[id] ?? NO_TURN
