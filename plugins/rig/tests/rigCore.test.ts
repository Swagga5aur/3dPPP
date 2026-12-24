// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { bindDistances } from '../core/bind'
import { findClashes } from '../core/clash'
import { aloneWith, bend, boneGroups, skinWeights } from '../core/skin'
import { canTurn, fromAngles, movesOf, moved, pivotsOf, reach, toAngles, turnedAbout, turningOf, withoutJoint, type Joint, type Pose } from '../core/skeleton'

const joint = (id: number, parent: number | null, at: Vec3, stiff = 0.5): Joint => ({ id, parent, at, stiff })
const near = (a: readonly number[], b: readonly number[], digits = 3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], digits))

/** A closed tube along X from 0 to `length`, round (y, z). */
function tube(length: number, r: number, y = 0, z = 0, rings = 61, around = 24) {
  const p: number[] = [], t: number[] = []
  for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) {
    const a = (2 * Math.PI * k) / around
    p.push((length * i) / (rings - 1), y + r * Math.cos(a), z + r * Math.sin(a))
  }
  for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) {
    const a = i * around + k, b = i * around + ((k + 1) % around)
    t.push(a, b, a + around, b, b + around, a + around)
  }
  const first = p.length / 3
  p.push(0, y, z, length, y, z)
  for (let k = 0; k < around; k++) {
    const l = (rings - 1) * around, m = (k + 1) % around
    t.push(first, m, k, first + 1, l + k, l + m)
  }
  return { positions: Float32Array.from(p), indices: Uint32Array.from(t) }
}

function volume(p: Float32Array, t: Uint32Array): number {
  let six = 0
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]
    six += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  return Math.abs(six / 6)
}

// The body's middle at 0, a shoulder, an elbow, a hand.
const ARM = [joint(1, null, [2, 0, 0]), joint(2, 1, [20, 0, 0]), joint(3, 2, [60, 0, 0]), joint(4, 3, [98, 0, 0])]

describe('the skeleton', () => {
  it('turns what lies beyond a joint, and holds the first still', () => {
    const moves = movesOf(ARM, { 3: fromAngles([0, 0, 90]), 1: fromAngles([0, 0, 45]) })
    near(moved(moves.get(1)!, [2, 5, 0]), [2, 5, 0])
    near(moved(moves.get(3)!, ARM[2].at), [60, 0, 0])
    near(moved(moves.get(4)!, ARM[3].at), [60, 38, 0])
    expect([1, 2, 3, 4].map((id) => canTurn(ARM, id))).toEqual([false, true, true, false])
  })

  it('brings a hand where it is dragged, bone lengths kept', () => {
    const target: Vec3 = [50, 45, 12]
    const pose = reach(ARM, {}, 4, target)
    const moves = movesOf(ARM, pose)
    near(moved(moves.get(4)!, ARM[3].at), target, 2)
    const elbow = moved(moves.get(3)!, ARM[2].at)
    expect(Math.hypot(elbow[0] - 20, elbow[1], elbow[2])).toBeCloseTo(40, 3)
    // Out of reach, the arm points at it.
    const far = moved(movesOf(ARM, reach(ARM, {}, 4, [20, 500, 0])).get(4)!, ARM[3].at)
    near(far, [20, 78, 0], 0)
  })

  it('moves one limb and not the others that leave the same joint', () => {
    const body = [...ARM.slice(0, 2), joint(3, 2, [40, 10, 0]), joint(4, 3, [60, 10, 0]), joint(5, 2, [40, -10, 0]), joint(6, 5, [60, -10, 0])]
    expect(pivotsOf(body, 4, false)).toEqual([3])
    expect(pivotsOf(body, 3, false)).toEqual([2])
    expect(pivotsOf(ARM, 4, false)).toEqual([3, 2])
    expect(pivotsOf(ARM, 4, true)).toEqual([3])
    expect(pivotsOf(ARM, 2, false)).toEqual([])
  })

  it('turns a limb by hand, about lines that go with the pose', () => {
    const at = (pose: Pose, id: number) => moved(movesOf(ARM, pose).get(id)!, ARM[id - 1].at)
    const bent: Pose = { 3: fromAngles([0, 0, 90]) }
    // The shoulder twisted: the elbow stays, the bent forearm goes round.
    const shoulder = turningOf(ARM, bent, 2)!
    near(shoulder.axes[0], [1, 0, 0])
    const twisted = turnedAbout(ARM, bent, 2, shoulder.axes[0], Math.PI / 2)
    near(at(twisted, 3), [60, 0, 0])
    near(at(twisted, 4), [60, 0, 38])
    // The hand twists the forearm about where it points now, and stays put.
    const hand = turningOf(ARM, twisted, 4)!
    expect([hand.pivot, hand.axes.length]).toEqual([3, 1])
    near(hand.axes[0], [0, 0, 1])
    near(at(turnedAbout(ARM, twisted, 3, hand.axes[0], 1), 4), [60, 0, 38])
    // Three lines square to one another; none for the still first joint, nor
    // for a tip that shares its joint with another limb.
    const [a, b, c] = turningOf(ARM, twisted, 3)!.axes
    for (const [x, y] of [[a, b], [b, c], [c, a]]) expect(x[0] * y[0] + x[1] * y[1] + x[2] * y[2]).toBeCloseTo(0, 6)
    expect(turningOf(ARM, {}, 1)).toBeNull()
    expect(turningOf([...ARM, joint(5, 3, [90, 20, 0])], {}, 4)).toBeNull()
  })

  it('stays one skeleton as joints are taken out', () => {
    expect(withoutJoint(ARM, 3).map((j) => [j.id, j.parent])).toEqual([[1, null], [2, 1], [4, 2]])
    expect(withoutJoint(ARM, 1).map((j) => [j.id, j.parent])).toEqual([[2, null], [3, 2], [4, 3]])
    const two = [joint(1, null, [0, 0, 0]), joint(2, 1, [1, 0, 0]), joint(3, 1, [0, 1, 0])]
    expect(withoutJoint(two, 1).map((j) => [j.id, j.parent])).toEqual([[2, null], [3, 2]])
    expect(withoutJoint(two.slice(0, 1), 1)).toEqual([])
  })

  it('reads a turn as angles and back', () => near(toAngles(fromAngles([20, -35, 70])), [20, -35, 70]))
})

describe('the surface bent', () => {
  const { positions, indices } = tube(100, 8)
  const skin = skinWeights(bindDistances(positions, indices, boneGroups(ARM), 2e5), ARM)
  const pose: Pose = { 3: fromAngles([0, 0, 80]) }

  it('leaves the model as it is with no turn', () => near([...bend(positions, skin, movesOf(ARM, {})).slice(0, 300)], [...positions.slice(0, 300)], 4))

  it('moves the forearm whole, holds the rest, and keeps the elbow round', () => {
    const out = bend(positions, skin, movesOf(ARM, pose))
    const moves = movesOf(ARM, pose)
    for (let v = 0; v < positions.length / 3; v++) {
      const p: Vec3 = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
      const q = [out[v * 3], out[v * 3 + 1], out[v * 3 + 2]]
      if (p[0] < 40) near(q, p, 3)
      if (p[0] > 80) near(q, moved(moves.get(3)!, p), 3)
    }
    const ratio = volume(out, indices) / volume(positions, indices)
    expect(ratio).toBeGreaterThan(0.93)
    expect(ratio).toBeLessThan(1.07)
  })

  it('never parts two corners of a triangle by much, however far from the bones', () => {
    // A tail beside a leg: a tube across the end of another, bones in one.
    const leg = tube(100, 12, 0, 0), n = leg.positions.length / 3
    const down = tube(80, 10)
    for (let i = 0; i < n * 3; i += 3) down.positions.set([20 + down.positions[i + 1], -down.positions[i], down.positions[i + 2]], i)
    const all = { positions: Float32Array.from([...leg.positions, ...down.positions]), indices: Uint32Array.from([...leg.indices, ...[...down.indices].map((i) => i + n)]) }
    const tail = [joint(1, null, [70, 0, 0]), joint(2, 1, [25, 0, 0]), joint(3, 2, [2, 0, 0])]
    const out = bend(all.positions, skinWeights(bindDistances(all.positions, all.indices, boneGroups(tail), 2e5), tail), movesOf(tail, { 2: fromAngles([0, 0, -50]) }))
    const edge = (p: Float32Array, a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])
    let worst = 0
    for (let i = 0; i < all.indices.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const [v, w] = [all.indices[i + a], all.indices[i + b]]
      worst = Math.max(worst, edge(out, v, w) / edge(all.positions, v, w))
    }
    // The far end swings by 70 across a blend about 36 wide, so some stretch
    // there is due; torn apart, an edge would be tens of times as long.
    expect(worst).toBeLessThan(7)
  })

  it('leaves alone what is far from the bones but on the still side', () => {
    // A thick body with bones only along one end of it, a tail bent at 30.
    const fat = tube(100, 25)
    const tail = [joint(1, null, [50, 0, 0]), joint(2, 1, [30, 0, 0]), joint(3, 2, [2, 0, 0])]
    const out = bend(fat.positions, skinWeights(bindDistances(fat.positions, fat.indices, boneGroups(tail), 2e5), tail), movesOf(tail, { 2: fromAngles([0, 0, 60]) }))
    for (let i = 0; i < out.length; i += 3) if (fat.positions[i] > 64) near([...out.slice(i, i + 3)], [...fat.positions.slice(i, i + 3)], 3)
  })

  it('bends over a shorter stretch at a stiff joint', () => {
    const bent = (stiff: number) => {
      const joints = ARM.map((j) => ({ ...j, stiff }))
      return aloneWith(skinWeights(bindDistances(positions, indices, boneGroups(joints), 2e5), joints)).filter((a) => a < 0).length
    }
    expect(bent(0.9)).toBeLessThan(bent(0.5) / 2)
    expect(bent(0.1)).toBeGreaterThan(bent(0.5) * 1.3)
  })

  it('goes through the body, not across the air', () => {
    // Two tubes side by side, a gap between them and joined by nothing, and
    // the bones in the first: a third runs in the second.
    const a = tube(100, 8), b = tube(100, 8, 22)
    const n = a.positions.length / 3
    const both = { positions: Float32Array.from([...a.positions, ...b.positions]), indices: Uint32Array.from([...a.indices, ...[...b.indices].map((i) => i + n)]) }
    const far = bindDistances(both.positions, both.indices, [{ joint: 1, bones: [[[5, 0, 0], [95, 0, 0]]] }, { joint: 2, bones: [[[95, 0, 0], [95, 22, 0]], [[95, 22, 0], [5, 22, 0]]] }], 2e5).far
    // At the end away from the bridge: by air 14 from the first bone, by the
    // body all the way round.
    let v = n
    for (let i = n; i < 2 * n; i++) if (both.positions[i * 3] < 1 && both.positions[i * 3 + 1] < both.positions[v * 3 + 1]) v = i
    expect(far[v * 2 + 1]).toBeLessThan(12)
    expect(far[v * 2]).toBeGreaterThan(80)
  })
})

describe('the surface run into itself', () => {
  const { positions, indices } = tube(100, 8)
  const skin = skinWeights(bindDistances(positions, indices, boneGroups(ARM), 2e5), ARM)
  const at = (deg: number) => findClashes(positions, bend(positions, skin, movesOf(ARM, { 3: fromAngles([0, 0, deg]) })), indices, aloneWith(skin))
  it('is found where an arm folds onto itself, and not where it bends a little', () => {
    expect(at(0).points.length).toBe(0)
    expect(at(30).points.length).toBe(0)
    const folded = at(170)
    expect(folded.done).toBe(true)
    expect(folded.points.length).toBeGreaterThan(0)
  })
})
