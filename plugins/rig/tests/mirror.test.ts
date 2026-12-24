// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest'
import type { PluginHost } from '../../../src/plugins/api'
import type { Vec3 } from '../../../src/core/types'
import { addJoint, removeJoint, setAngles, setMirror, setStiff, splitBone, straighten } from '../app/rigActions'
import { across, movedBoth, posedBoth, twinsOf, type Sides } from '../core/mirror'
import { fromAngles, moved, movesOf, reach, type Joint } from '../core/skeleton'
import { RIG_START, useRig } from '../state/rigStore'

const SIDES: Sides = { axis: 0, at: 5, near: 8 }
const joint = (id: number, parent: number | null, at: Vec3): Joint => ({ id, parent, at, stiff: 0.5 })
/** A body, a neck, and an arm of two bones each side, the right a little off. */
const BOTH = [joint(1, null, [5, 0, 0]), joint(2, 1, [5, 0, 30]), joint(3, 1, [15, 0, 20]), joint(4, 3, [30, 2, 20]), joint(5, 4, [45, 0, 20]), joint(6, 1, [-5, 1, 20]), joint(7, 6, [-20, 2, 20]), joint(8, 7, [-35, 0, 20])]
const near = (a: readonly number[], b: readonly number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 4))
const s = () => useRig.getState()
const at = (id: number) => s().joints.find((j) => j.id === id)!.at

describe('the two sides', () => {
  it('pairs the joints opposite each other, and leaves one alone that has none', () => {
    expect([...twinsOf(BOTH, SIDES)].sort((a, b) => a[0] - b[0])).toEqual([[1, 1], [2, 2], [3, 6], [4, 7], [5, 8], [6, 3], [7, 4], [8, 5]])
    const one = twinsOf(BOTH.slice(0, 5), SIDES)
    expect([one.get(2), one.get(3), one.get(5)]).toEqual([2, undefined, undefined])
  })

  it('moves a joint and its like, and keeps one in the middle there', () => {
    const to = movedBoth(BOTH, SIDES, 4, [32, 5, 25])
    near(to[3].at, [32, 5, 25])
    near(to[6].at, [-22, 5, 25])
    near(movedBoth(BOTH, SIDES, 2, [9, 1, 33])[1].at, [5, 1, 33])
  })

  it('poses the other hand where a mirror shows this one', () => {
    const even = movedBoth(BOTH, SIDES, 3, [15, 0, 20])
    const pose = posedBoth(even, SIDES, {}, reach(even, {}, 5, [25, -20, 35]))
    const moves = movesOf(even, pose)
    near(moved(moves.get(8)!, even[7].at), across(SIDES, moved(moves.get(5)!, even[4].at)))
    // A head turns alone.
    expect(Object.keys(posedBoth(BOTH, SIDES, {}, { 2: fromAngles([0, 0, 40]) }))).toEqual(['2'])
  })
})

describe('working on both sides', () => {
  const answer = { now: SIDES as Sides | null }
  const host = { clientRef: { current: { pluginCall: async () => answer.now } } } as unknown as PluginHost
  beforeEach(async () => {
    answer.now = SIDES
    useRig.setState({ ...RIG_START, mesh: { positions: new Float32Array(9), indices: new Uint32Array(3), labels: null } })
    await setMirror(host, true)
  })

  it('places a limb on both, and a neck once', () => {
    addJoint([5.5, 0, 0])
    addJoint([15, 0, 20])
    addJoint([30, 0, 20])
    expect(s().joints.map((j) => [j.id, j.parent])).toEqual([[1, null], [2, 1], [3, 1], [4, 2], [5, 3]])
    near(at(1), [5, 0, 0])
    near(at(5), [-20, 0, 20])
    useRig.setState({ selected: 1 })
    addJoint([6, 0, 30])
    expect(s().joints.length).toBe(6)
    near(at(6), [5, 0, 30])
  })

  it('splits, stiffens, turns and removes on both', () => {
    useRig.setState({ joints: BOTH, nextId: 9, owners: [0, 7] })
    setStiff(4, 0.9)
    expect(s().joints.filter((j) => j.stiff === 0.9).map((j) => j.id)).toEqual([4, 7])
    setAngles(4, [10, 20, 30])
    expect(Object.keys(s().pose)).toEqual(['4', '7'])
    straighten(7)
    expect(s().pose).toEqual({})
    splitBone(5)
    expect(s().joints.slice(-2).map((j) => j.parent)).toEqual([4, 7])
    expect([s().selected, s().joints.find((j) => j.id === 8)!.parent]).toEqual([9, 10])
    removeJoint(4)
    expect(s().joints.some((j) => j.id === 4 || j.id === 7)).toBe(false)
    expect(s().owners).toEqual([0, 6])
    // On one side alone once it is off.
    void setMirror(host, false)
    removeJoint(3)
    expect(s().joints.some((j) => j.id === 6)).toBe(true)
  })

  it('stays off for a model with no two sides, and says so', async () => {
    useRig.setState({ mirror: false, sides: null })
    answer.now = null
    await setMirror(host, true)
    expect([s().mirror, s().notice?.bad]).toEqual([false, true])
  })
})
