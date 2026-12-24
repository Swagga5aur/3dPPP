// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { bindDistances } from '../core/bind'
import { AIR, fillBody } from '../core/body'
import { boneGroups, skinWeights } from '../core/skin'
import type { Joint } from '../core/skeleton'
import { suggestSkeleton } from '../core/suggest'
import { findWings, type WingKind } from '../core/wings'

/** Boxes run into one another, each cut into a grid of `m` a side. */
function boxes(list: [Vec3, Vec3][], m = 12) {
  const p: number[] = [], t: number[] = []
  for (const [lo, hi] of list) for (let k = 0; k < 3; k++) for (const end of [lo, hi]) {
    const at = p.length / 3, a = (k + 1) % 3, b = (k + 2) % 3
    for (let i = 0; i <= m; i++) for (let j = 0; j <= m; j++) {
      const q = [0, 0, 0]
      q[k] = end[k]
      q[a] = lo[a] + ((hi[a] - lo[a]) * i) / m
      q[b] = lo[b] + ((hi[b] - lo[b]) * j) / m
      p.push(...q)
    }
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) {
      const v = at + i * (m + 1) + j
      t.push(v, v + m + 1, v + 1, v + 1, v + m + 1, v + m + 2)
    }
  }
  return { positions: Float32Array.from(p), indices: Uint32Array.from(t) }
}

const TRUNK: [Vec3, Vec3] = [[-15, -10, 40], [15, 10, 90]]
const LEGS: [Vec3, Vec3][] = [[[-13, -5, 0], [-3, 5, 45]], [[3, -5, 0], [13, 5, 45]]]
const ARMS: [Vec3, Vec3][] = [[[-60, -4, 76], [-10, 4, 84]], [[10, -4, 76], [60, 4, 84]]]
/** The trunk rounded: a box has corners, which stand out too. */
function round(list: ReturnType<typeof boxes>, m = 12) {
  const n = 6 * (m + 1) ** 2, p = list.positions
  for (let v = 0; v < n; v++) {
    const q = [p[v * 3] / 15, p[v * 3 + 1] / 10, (p[v * 3 + 2] - 65) / 25], r = Math.max(...q.map(Math.abs)) / Math.hypot(...q)
    p.set([q[0] * r * 18, q[1] * r * 13, 65 + q[2] * r * 28], v * 3)
  }
  return list
}
const figure = round(boxes([TRUNK, ...LEGS, ...ARMS]))

describe('the model as a body', () => {
  it('is filled inside and has air all round', () => {
    const { lo, h, nx, ny, kind } = fillBody(figure.positions, figure.indices, 1e5)
    const at = (p: Vec3) => {
      const [x, y, z] = p.map((v, k) => Math.floor((v - lo[k]) / h))
      return kind[x + nx * y + nx * ny * z]
    }
    expect([at([0, 0, 65]), at([8, 0, 20])]).not.toContain(AIR)
    expect([at([0, 0, 20]), at([40, 0, 40])]).toEqual([AIR, AIR])
  })
})

describe('a skeleton suggested', () => {
  const { joints, limbs } = suggestSkeleton(figure.positions, figure.indices, null, 6e4)
  const tips = joints.filter((_, i) => i > 0 && !joints.some((j) => j.parent === i)).map((j) => j.at)

  it('has a limb for each arm and leg, its end near theirs', () => {
    expect(limbs).toBe(4)
    for (const end of [[-60, 0, 80], [60, 0, 80], [-8, 0, 0], [8, 0, 0]]) {
      expect(Math.min(...tips.map((p) => Math.hypot(p[0] - end[0], p[1] - end[1], p[2] - end[2])))).toBeLessThan(10)
    }
  })

  it('starts in the trunk, hangs each joint from one before it, inside the model', () => {
    const inside = (p: Vec3) => [TRUNK, ...LEGS, ...ARMS].some(([lo, hi]) => p.every((x, k) => x > lo[k] - 1 && x < hi[k] + 1))
    joints.forEach((j, i) => {
      if (i === 0) expect(j.parent).toBeNull()
      else expect(j.parent).toBeLessThan(i)
      expect(inside(j.at)).toBe(true)
    })
    expect(Math.abs(joints[0].at[0])).toBeLessThan(3)
    expect(joints[0].at[2]).toBeGreaterThan(40)
  })

  it('is the same on both sides', () => {
    for (const { at } of joints) expect(Math.min(...joints.map((j) => Math.hypot(j.at[0] + at[0], j.at[1] - at[1], j.at[2] - at[2])))).toBeLessThan(3)
  })

  it('has fewer limbs when asked, both of a pair, and none in a ball', () => {
    // One leg found is made on the other side too.
    expect(suggestSkeleton(figure.positions, figure.indices, 3, 6e4).limbs).toBe(4)
    expect(suggestSkeleton(figure.positions, figure.indices, 1, 6e4).limbs).toBeLessThan(4)
    const ball = boxes([[[-1, -1, -1], [1, 1, 1]]])
    for (let v = 0; v < ball.positions.length; v += 3) {
      const long = Math.hypot(...ball.positions.subarray(v, v + 3))
      for (let k = 0; k < 3; k++) ball.positions[v + k] /= long
    }
    expect(suggestSkeleton(ball.positions, ball.indices, null, 3e4)).toMatchObject({ limbs: 0, joints: [{ parent: null }] })
    expect(suggestSkeleton(new Float32Array(0), new Uint32Array(0)).limbs).toBe(0)
  })
})

describe('wings', () => {
  /** A bird: a round body, two flat wings, a leg below each side. */
  const bird = round(boxes([TRUNK, [[-90, -1, 50], [-10, 1, 85]], [[10, -1, 50], [90, 1, 85]], ...LEGS], 20), 20)
  const found = findWings(bird.positions, bird.indices, 1e5)
  const side = (label: number) => bird.positions[found.at.indexOf(label) * 3] > 0

  it('are found as a pair, and nothing else is', () => {
    expect(found.guess).toEqual(['wing', 'wing'])
    expect(side(1)).not.toBe(side(2))
    for (let v = 0; v < found.at.length; v++) {
      const x = Math.abs(bird.positions[v * 3])
      if (x > 40) expect(found.at[v]).toBeGreaterThan(0)
      if (x < 12) expect(found.at[v]).toBe(0)
    }
    expect(findWings(figure.positions, figure.indices, 1e5).guess).toEqual([])
    expect(findWings(new Float32Array(0), new Uint32Array(0)).guess).toEqual([])
  })

  it('get one limb each from root to tip, the same on both sides', () => {
    const { joints, limbs } = suggestSkeleton(bird.positions, bird.indices, null, 1e5, null, ['wing', 'wing'])
    // The top of the body may count as a head.
    expect([4, 5]).toContain(limbs)
    const out = joints.filter((j) => Math.abs(j.at[0]) > 25).map((j) => j.at[0]).sort((a, b) => a - b)
    expect(out.length).toBe(4)
    expect(out[0]).toBeLessThan(-75)
    expect(out[0] + out[3]).toBeCloseTo(0, 0)
  })

  it('go with their joints whole, the same on both sides', () => {
    const js = suggestSkeleton(bird.positions, bird.indices, null, 1e5, null, ['wing', 'wing']).joints.map((j, i): Joint => ({ id: i + 1, parent: j.parent === null ? null : j.parent + 1, at: j.at, stiff: 0.5 }))
    const bound = bindDistances(bird.positions, bird.indices, boneGroups(js), 2e5)
    for (let v = 0; v < bound.loose.length; v++) if (Math.abs(bird.positions[v * 3]) > 25) expect(bound.loose[v]).toBeLessThan(0.02)
    // And folds along one line: what is well out takes all of the outer bone's
    // turn, to its corners, what is well in none.
    const { start, joint: of, weight, joints } = skinWeights(bound, js)
    const tip = js.reduce((a, b) => (b.at[0] > a.at[0] ? b : a)), elbow = js.find((j) => j.id === tip.parent)!
    for (let v = 0; v < start.length - 1; v++) {
      const x = bird.positions[v * 3]
      if (x < 15 || Math.abs(x - elbow.at[0]) < 22) continue
      let w = 0
      for (let i = start[v]; i < start[v + 1]; i++) if (joints[of[i]] === elbow.id) w += weight[i]
      expect(w).toBeCloseTo(x > elbow.at[0] ? 1 : 0, 1)
    }
  })

  it('get no joints when they are to be skipped, on that side alone', () => {
    const left = side(1) ? 1 : 0, kinds: WingKind[] = ['wing', 'wing']
    kinds[left] = 'none'
    const xs = suggestSkeleton(bird.positions, bird.indices, null, 1e5, null, kinds).joints.map((j) => j.at[0])
    expect(Math.min(...xs)).toBeGreaterThan(-25)
    expect(Math.max(...xs)).toBeGreaterThan(75)
  })
})

describe('how far a limb reaches', () => {
  // A wide body with a long chin, a leg at one side that ends in a long toe.
  const wide = boxes([[[-40, -20, 20], [40, 20, 60]], [[-40, -70, 40], [40, -15, 55]], [[20, -6, 0], [32, 6, 25]], [[22, -45, 0], [30, 0, 6]]], 20)
  const joint = (id: number, parent: number | null, at: Vec3): Joint => ({ id, parent, at, stiff: 0.5 })
  const LEG = [joint(1, null, [0, 0, 40]), joint(2, 1, [26, 0, 30]), joint(3, 2, [26, 0, 4])]
  const bound = bindDistances(wide.positions, wide.indices, boneGroups(LEG), 2e5)
  const skin = skinWeights(bound, LEG)
  /** How much of the leg's turn is taken on average where `is` says. */
  const share = (is: (x: number, y: number, z: number) => boolean) => {
    let sum = 0, n = 0
    for (let v = 0; v < wide.positions.length / 3; v++) {
      if (!is(wide.positions[v * 3], wide.positions[v * 3 + 1], wide.positions[v * 3 + 2])) continue
      n++
      for (let i = skin.start[v]; i < skin.start[v + 1]; i++) if (skin.joint[i] === 1) sum += skin.weight[i]
    }
    return sum / n
  }
  it('leaves a chin and the far side with the body', () => {
    expect(share((_, y, z) => y < -50 && z > 35)).toBeLessThan(0.02)
    expect(share((x) => x < -10)).toBeLessThan(0.02)
  })
  it('keeps the leg, and the toe however long', () => {
    expect(share((_, y, z) => z < 15 && y > -10)).toBeGreaterThan(0.95)
    expect(share((_, y, z) => z < 10 && y < -35)).toBeGreaterThan(0.95)
  })
  it('keeps a flat wing to its edges', () => {
    const bird = boxes([[[-20, -20, -20], [20, 20, 20]], [[15, -18, -1], [100, 18, 1]]], 20)
    const wing = [joint(1, null, [0, 0, 0]), joint(2, 1, [25, 0, 0]), joint(3, 2, [95, 0, 0])]
    const { start, joint: of, weight } = skinWeights(bindDistances(bird.positions, bird.indices, boneGroups(wing), 2e5), wing)
    let least = 1
    for (let v = 0; v < start.length - 1; v++) {
      if (bird.positions[v * 3] < 60) continue
      let w = 0
      for (let i = start[v]; i < start[v + 1]; i++) if (of[i] === 1) w += weight[i]
      least = Math.min(least, w)
    }
    expect(least).toBeGreaterThan(0.95)
  })
  it('gives every vertex whole', () => {
    for (let v = 0; v < skin.start.length - 1; v++) {
      let sum = 0
      for (let i = skin.start[v]; i < skin.start[v + 1]; i++) sum += skin.weight[i]
      expect(sum).toBeCloseTo(1, 5)
    }
  })
})
