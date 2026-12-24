// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { offeredPaint, offerPaint, type OfferedPaint } from '../../../src/app/surfacePaint'
import { clearHistory, configureHistory, installHistory, undo } from '../../../src/state/historyStore'
import { bindDistances } from '../core/bind'
import { boneGroups } from '../core/skin'
import { addJoint, boundNow, buildPosed, drag, paintToTake, posedPositions, removeJoint, setAngles, setStiff, splitBone } from '../app/rigActions'
import { rigSection } from '../app/projectSection'
import { registerRigHistory } from '../app/rigHistory'
import { placesKey, RIG_START, useRig } from '../state/rigStore'

const s = () => useRig.getState()
/** Three small triangles along X, at 0, 50 and 100. */
const mesh = {
  positions: Float32Array.from([0, 50, 100].flatMap((x) => [x, 0, 0, x + 1, 0, 0, x, 1, 0])),
  indices: Uint32Array.from({ length: 9 }, (_, i) => i),
  labels: Uint8Array.from([1, 0, 2]),
}

describe('the Rig workspace', () => {
  let stops: (() => void)[] = []
  afterEach(() => stops.forEach((stop) => stop()))
  beforeEach(() => {
    clearHistory()
    stops = [configureHistory({}), installHistory(), registerRigHistory()].reverse()
    useRig.setState({ ...RIG_START, mesh, palette: ['#ff0000', '#00ff00'] })
    for (const x of [0, 30, 60, 100]) addJoint([x, 0, 0])
  })

  it('joins each joint to the one in hand, a limb leaving where one is chosen', () => {
    expect(s().joints.map((j) => j.parent)).toEqual([null, 1, 2, 3])
    useRig.setState({ selected: 2 })
    addJoint([30, 40, 0])
    expect(s().joints.at(-1)!.parent).toBe(2)
    expect(s().selected).toBe(5)
  })

  it('takes each change back as one step', async () => {
    splitBone(4)
    expect(s().joints.find((j) => j.id === 5)!.at).toEqual([80, 0, 0])
    expect(s().joints.find((j) => j.id === 4)!.parent).toBe(5)
    await undo()
    expect(s().joints.length).toBe(4)
    setAngles(3, [0, 0, 90])
    removeJoint(3)
    expect(s().pose).toEqual({})
    await undo()
    expect(s().pose[3]).toBeDefined()
  })

  it('makes one step of a drag, and none of one given up', async () => {
    const first = s().joints
    const at = (x: number) => ({ joints: first.map((j) => (j.id === 4 ? { ...j, at: [x, 5, 0] as [number, number, number] } : j)) })
    drag('joint', 'start', null)
    for (const x of [101, 105, 110]) drag('joint', 'move', at(x))
    drag('joint', 'end', null)
    expect(s().joints[3].at[0]).toBe(110)
    await undo()
    expect(s().joints).toBe(first)
    drag('joint', 'start', null)
    drag('joint', 'move', at(120))
    drag('joint', 'cancel', null)
    expect(s().joints).toBe(first)
  })

  it('poses the surface, its colours in place, and measures again only when a joint moves', () => {
    const bind = () => useRig.setState({ bound: { ...bindDistances(mesh.positions, mesh.indices, boneGroups(s().joints), 5e4), mesh, key: placesKey(s().joints) } })
    bind()
    setAngles(3, [0, 0, 90])
    const posed = posedPositions()!
    expect([...posed.slice(0, 3)]).toEqual([0, 0, 0])
    expect(posed[18]).toBeCloseTo(60, 3)
    expect(posed[19]).toBeCloseTo(40, 3)
    setStiff(3, 0.9)
    expect(boundNow()).not.toBeNull()
    expect(buildPosed()!.bytes.length).toBeGreaterThan(500)
    splitBone(4)
    expect(boundNow()).toBeNull()
  })

  it('comes back from a project file, and turns down a broken one', () => {
    setAngles(3, [10, 0, 0])
    setStiff(2, 0.2)
    const { joints, pose } = s()
    const ctx = { sources: {} as never, addMember: () => {} }
    const part = JSON.parse(JSON.stringify(rigSection.collect({ ...ctx, scanSaved: true })))
    expect(rigSection.collect({ ...ctx, scanSaved: false })).toBeUndefined()
    useRig.setState({ ...RIG_START })
    const read = { manifest: {} as never, members: new Map() }
    rigSection.prepare(part, read)()
    expect(s().joints).toEqual(joints)
    expect(s().pose[3][0]).toBeCloseTo(pose[3][0], 6)
    expect(s().nextId).toBe(5)
    const broken = [{ ...part, joints: [{ ...part.joints[0], parent: 9 }] }, { ...part, joints: part.joints.slice(1) }, { ...part, pose: { 3: [0, 0, 'x', 1] } }]
    for (const b of broken) expect(() => rigSection.prepare(b, read)).toThrow()
    rigSection.prepare(undefined, read)()
    expect(s().joints).toEqual([])
  })

  it('goes before the paint it was made from, and never takes itself in', () => {
    const offer = (version: number, reshaped?: boolean) => ({ source: '', version, reshaped, palette: [], bare: '', surface: () => mesh }) as OfferedPaint
    offerPaint('colorize', offer(1))
    offerPaint('rig', offer(-1, true))
    expect(offeredPaint()!.version).toBe(-1)
    expect(paintToTake()!.version).toBe(1)
    offerPaint('rig', null)
    offerPaint('colorize', null)
    expect(paintToTake()).toBeNull()
  })
})
