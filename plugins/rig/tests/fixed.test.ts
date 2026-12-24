// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginHost } from '../../../src/plugins/api'
import { offerPaint, type PaintedSurface } from '../../../src/app/surfacePaint'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { clearHistory, configureHistory, installHistory, undo } from '../../../src/state/historyStore'
import { rigSection } from '../app/projectSection'
import { clearFixed, commitFixed, labelInHand, posedPositions, setAngles, setSoft, takeModel } from '../app/rigActions'
import { registerRigHistory } from '../app/rigHistory'
import { answerWings, clearSkeleton, clickWing, removeJoint, setWing, suggestJoints, suggestWithWings } from '../app/rigActions'
import { bindDistances } from '../core/bind'
import { fixedVertices, stillness } from '../core/fixed'
import { boneGroups } from '../core/skin'
import { placesKey, RIG_START, SOFT, useRig } from '../state/rigStore'

/** A strip along X, 100 long and 10 wide, a pair of triangles each 10. */
const strip = () => {
  const p: number[] = [], t: number[] = []
  for (let i = 0; i <= 10; i++) p.push(i * 10, 0, 0, i * 10, 10, 0)
  for (let i = 0; i < 10; i++) t.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3)
  return { positions: Float32Array.from(p), indices: Uint32Array.from(t) }
}
const s = () => useRig.getState()

describe('what stays still', () => {
  it('is every vertex under the paint, and the corners of a large triangle dabbed in its middle', () => {
    const { positions, indices } = strip()
    const area = new TrianglePaint(positions, indices)
    area.setTriangles([18, 19], 1)
    expect([...fixedVertices(area, positions)].flatMap((f, v) => (f ? [v] : []))).toEqual([18, 19, 20, 21])
    area.clear()
    area.paint({ centre: [3, 3, 0], radius: 1, normal: null, label: 1, finest: 0.2 })
    expect([...fixedVertices(area, positions)].flatMap((f, v) => (f ? [v] : []))).toEqual([0, 1, 2])
  })

  it('is found on a model cut finer along its colours', () => {
    const { positions, indices } = strip()
    const area = new TrianglePaint(positions, indices)
    area.paint({ centre: [0, 0, 0], radius: 6, normal: null, label: 1, finest: 0.5 })
    const finer = Float32Array.from([...positions, 4, 0, 0, 7, 0, 0, 2, 2, 0, 95, 5, 0])
    expect([...fixedVertices(area, finer).slice(22)]).toEqual([1, 0, 1, 0])
  })

  it('goes over to moving along the surface, further the softer, and not across a gap', () => {
    const one = strip(), n = one.positions.length / 3
    // A second strip a hair above the first, joined to it nowhere.
    const positions = Float32Array.from([...one.positions, ...one.positions.map((x, i) => (i % 3 === 2 ? 0.1 : x))])
    const indices = Uint32Array.from([...one.indices, ...[...one.indices].map((i) => i + n)])
    const fixed = new Uint8Array(n * 2)
    fixed[0] = fixed[1] = 1
    const along = (soft: number) => { const f = stillness(positions, indices, fixed, soft).still; return Array.from({ length: 11 }, (_, i) => f[i * 2]) }
    expect(along(0)).toEqual([1, ...Array<number>(10).fill(0)])
    const soft = along(1)
    for (let i = 1; i < 11; i++) expect(soft[i]).toBeLessThanOrEqual(soft[i - 1])
    expect(soft[1]).toBeGreaterThan(0.5)
    expect(soft[4]).toBe(0)
    expect(along(0.7)[1]).toBeLessThan(soft[1])
    expect(stillness(positions, indices, fixed, 1).still.slice(n).every((f) => f === 0)).toBe(true)
  })
})

describe('the Paint mode', () => {
  let stops: (() => void)[] = []
  const scan = strip()
  const host = { sceneRef: { current: { scanMesh: () => scan } } } as unknown as PluginHost
  afterEach(() => {
    offerPaint('colorize', null)
    stops.forEach((stop) => stop())
  })
  beforeEach(() => {
    clearHistory()
    stops = [configureHistory({}), installHistory(), registerRigHistory()].reverse()
    useRig.setState({ ...RIG_START, joints: [0, 50, 95].map((x, i) => ({ id: i + 1, parent: i || null, at: [x, 5, 0], stiff: 1 })), nextId: 4 })
    take()
  })
  const take = () => {
    takeModel(host)
    const mesh = s().mesh!
    useRig.setState({ bound: { ...bindDistances(mesh.positions, mesh.indices, boneGroups(s().joints), 5e4), mesh, key: placesKey(s().joints) } })
  }
  const fix = (...tris: number[]) => {
    s().area!.setTriangles(tris, 1)
    commitFixed(false)
  }
  const at = (v: number) => [...posedPositions()!.slice(v * 3, v * 3 + 3)]
  const rest = (v: number) => [...scan.positions.slice(v * 3, v * 3 + 3)]

  it('holds what is painted while the rest of the limb is posed', async () => {
    setSoft(0)
    setAngles(2, [0, 0, 60])
    const moved = at(20)
    expect(moved).not.toEqual(rest(20))
    fix(18, 19)
    for (const v of [18, 19, 20, 21]) at(v).forEach((x, k) => expect(x).toBeCloseTo(rest(v)[k], 4))
    expect(at(14)).not.toEqual(rest(14))
    // Undone, the paint itself goes as well.
    await undo()
    expect(at(20)).toEqual(moved)
    expect(s().area!.painted).toBe(false)
    fix(0)
    clearFixed()
    expect(s().fixed).toBeNull()
    await undo()
    expect(s().area!.node(0)).toBe(1)
  })

  it('takes what is painted for a joint along whole, and tells the two apart', async () => {
    setSoft(0)
    // Triangle 0 is by the still end, and would move with nothing.
    useRig.setState({ paintFor: 'joint', selected: 2 })
    s().area!.setTriangles([0], labelInHand())
    commitFixed(false)
    expect(s().owners).toEqual([0, 2])
    useRig.setState({ paintFor: 'still' })
    fix(18, 19)
    expect(s().owners).toEqual([0, 2])
    setAngles(2, [0, 0, 90])
    // A quarter turn about (50, 5).
    for (const v of [0, 1, 2]) at(v).forEach((x, k) => expect(x).toBeCloseTo([50 - (rest(v)[1] - 5), 5 + rest(v)[0] - 50, 0][k], 3))
    for (const v of [20, 21]) at(v).forEach((x, k) => expect(x).toBeCloseTo(rest(v)[k], 4))
    // Painted for a tip, which turns nothing: it goes with the joint before.
    const by2 = at(0)
    useRig.setState({ owners: [0, 3] })
    at(0).forEach((x, k) => expect(x).toBeCloseTo(by2[k], 4))
    useRig.setState({ owners: [0, 2] })
    // Its joint taken out, it goes with the one before; back again undone.
    removeJoint(2)
    expect(s().owners).toEqual([0, 1])
    await undo()
    expect(s().owners).toEqual([0, 2])
    // No skeleton, nothing to go with: only what stays still is left.
    clearSkeleton()
    expect([s().owners, s().area!.node(0), s().area!.node(18)]).toEqual([[0], 0, 1])
    await undo()
    expect([s().owners, s().area!.node(0), s().joints.length]).toEqual([[0, 2], 2, 3])
  })

  it('takes a suggested skeleton as one step, and says when there is none', async () => {
    const found = { joints: [{ parent: null, at: [50, 5, 0] }, { parent: 0, at: [90, 5, 0] }], limbs: 1 }
    let answer: unknown = found
    const asking = { clientRef: { current: { pluginCall: async () => answer } } } as unknown as PluginHost
    await suggestJoints(asking)
    expect([s().joints.map((j) => [j.id, j.parent]), s().limbs, s().selected, s().busy]).toEqual([[[4, null], [5, 4]], 1, 4, false])
    await undo()
    expect(s().joints.map((j) => j.id)).toEqual([1, 2, 3])
    answer = { joints: [{ parent: null, at: [0, 0, 0] }], limbs: 0 }
    await suggestJoints(asking)
    expect([s().joints.length, s().notice?.bad]).toEqual([3, true])
  })

  it('asks what the parts are that look like wings, and suggests with the answer', async () => {
    const asked: [string, unknown][] = []
    let guess: string[] = ['wing', 'limbs']
    const at = new Uint8Array(22)
    at.fill(1, 0, 6)
    at.fill(2, 16)
    const asking = { clientRef: { current: { pluginCall: async (_: string, op: string, req: { kinds?: unknown }) => {
      asked.push([op, req.kinds])
      return op === 'wings' ? { at, guess } : { joints: [{ parent: null, at: [50, 5, 0] }, { parent: 0, at: [90, 5, 0] }], limbs: 1 }
    } } } } as unknown as PluginHost
    await suggestWithWings(asking)
    expect([s().asking!.node(0), s().asking!.node(10), s().asking!.node(19), s().wings]).toEqual([1, 0, 2, ['wing', 'limbs']])
    // A click on the model goes round the kinds; one beside the parts does not.
    expect([clickWing(19), clickWing(10), clickWing(null)]).toEqual([true, false, false])
    expect(s().wings).toEqual(['wing', 'none'])
    setWing(0, 'limbs')
    await answerWings(asking)
    expect([s().asking, s().joints.length, asked.at(-1)]).toEqual([null, 2, ['suggest', ['limbs', 'none']]])
    // Another number of limbs keeps the answer; nothing found asks nothing.
    await suggestJoints(asking, 1)
    expect(asked.at(-1)).toEqual(['suggest', ['limbs', 'none']])
    guess = []
    await suggestWithWings(asking)
    expect([s().asking, asked.at(-1)]).toEqual([null, ['suggest', []]])
  })

  it('stays where it was painted when the model comes in other colours', () => {
    fix(18, 19)
    const area = s().area
    const surface: PaintedSurface = { positions: Float32Array.from([...scan.positions, 95, 0, 0]), indices: scan.indices, labels: new Uint8Array(20) }
    offerPaint('colorize', { source: '', version: 1, palette: ['#ff0000'], bare: '#888888', surface: () => surface })
    take()
    expect(s().area).toBe(area)
    setAngles(2, [0, 0, 60])
    for (const v of [20, 22]) at(v).forEach((x, k) => expect(x).toBeCloseTo(surface.positions[v * 3 + k], 4))
  })

  it('comes back from a project, and is let go on another mesh', () => {
    fix(18, 19)
    useRig.setState({ paintFor: 'joint', selected: 2 })
    s().area!.setTriangles([0], labelInHand())
    commitFixed(false)
    setSoft(0.7)
    const members = new Map<string, Uint8Array>()
    const ctx = { sources: {} as never, addMember: (name: string, bytes: Uint8Array) => void members.set(name, bytes) }
    const part = JSON.parse(JSON.stringify(rigSection.collect({ ...ctx, scanSaved: true })))
    expect(rigSection.members!(part)).toEqual([...members.keys()])
    const read = { manifest: {} as never, members }
    // Opened before the model is taken in: it waits for it.
    useRig.setState({ ...RIG_START })
    rigSection.prepare(part, read)()
    expect([s().area, s().soft]).toEqual([null, 0.7])
    takeModel(host)
    expect([0, 17, 18, 19].map((t) => s().area!.node(t))).toEqual([2, 0, 1, 1])
    expect([s().owners, s().paintFor]).toEqual([[0, 2], 'still'])
    // And over one taken in already.
    rigSection.prepare(undefined, read)()
    expect([s().area!.painted, s().fixed, s().soft]).toEqual([false, null, SOFT])
    rigSection.prepare(part, read)()
    expect(s().area!.node(18)).toBe(1)
    expect(() => rigSection.prepare(part, { ...read, members: new Map() })).toThrow()
    expect(() => rigSection.prepare({ ...part, fixed: { ...part.fixed, soft: 2 } }, read)).toThrow()
    expect(() => rigSection.prepare({ ...part, fixed: { ...part.fixed, owners: [0, 9] } }, read)).toThrow()
    // One from when all that was painted stayed still.
    rigSection.prepare({ ...part, fixed: { ...part.fixed, owners: undefined } }, read)()
    expect(s().owners).toEqual([0])
    // A project from before this opens as it did.
    const { fixed: _, ...old } = part
    rigSection.prepare(old, read)()
    expect([s().joints.length, s().fixed]).toEqual([3, null])
    useRig.setState({ ...RIG_START })
    rigSection.prepare(part, read)()
    takeModel({ sceneRef: { current: { scanMesh: () => ({ positions: scan.positions, indices: scan.indices.slice(3) }) } } } as unknown as PluginHost)
    expect([s().area!.painted, s().fixed]).toEqual([false, null])
  })
})
