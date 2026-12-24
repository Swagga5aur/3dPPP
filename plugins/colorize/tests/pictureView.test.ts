// SPDX-License-Identifier: AGPL-3.0-only
// The direction a picture was taken from, worked out from its pairs.
import { describe, expect, it } from 'vitest'
import { symmetricEigen } from '../../../src/paint/eigen'
import { viewFromPairs, type ViewPair } from '../core/pictureView'
import { ViewPlane, type ViewFrame } from '../core/pictureMapping'
import type { V3 } from '../../../src/paint/trianglePaint'
import { sheetView } from '../app/pictureProjection'
import { useColorize } from '../state/colorizeStore'

const unit = (a: V3): V3 => {
  const l = Math.hypot(...a)
  return [a[0] / l, a[1] / l, a[2] / l]
}
const angle = (a: V3, b: V3) => (Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI

/** Spots spread over a lumpy figure, and the way its surface faces at
 *  each: outward from its middle. */
const spots: V3[] = [
  [10, 0, 40],
  [-12, 3, 38],
  [0, 15, 20],
  [14, -8, 10],
  [-9, -12, 5],
  [3, 9, -15],
  [-6, 4, -30],
  [11, -3, -25],
  [0, -14, 0],
  [-15, 0, 15],
  [7, 12, 30],
  [-4, -6, -40],
]

/** The pairs a picture taken from `frame` gives, scaled, turned in the
 *  picture and shifted as a picture would be; `mirror` flips it left to
 *  right. */
function pairsSeenFrom(frame: ViewFrame, mirror = false): ViewPair[] {
  const plane = new ViewPlane(frame)
  const turn = 0.2
  return spots.map((p) => {
    const [x, y] = plane.at(p)
    const u = 3.1 * (Math.cos(turn) * x - Math.sin(turn) * y)
    const v = 3.1 * (Math.sin(turn) * x + Math.cos(turn) * y)
    return { picture: [500 + (mirror ? -u : u), 400 + v], model: p, facing: unit(p) }
  })
}

describe('symmetricEigen', () => {
  it('finds the eigenvalues of a symmetric matrix', () => {
    const { values, vectors } = symmetricEigen([
      [4, 1, 2],
      [1, 3, 0],
      [2, 0, 5],
    ])
    for (let e = 0; e < 3; e++) {
      const v = [vectors[0][e], vectors[1][e], vectors[2][e]]
      const mv = [4 * v[0] + v[1] + 2 * v[2], v[0] + 3 * v[1], 2 * v[0] + 5 * v[2]]
      for (let k = 0; k < 3; k++) expect(mv[k]).toBeCloseTo(values[e] * v[k], 9)
    }
    expect(values.reduce((a, b) => a + b, 0)).toBeCloseTo(12, 9)
  })
})

describe('the view worked out from the pairs', () => {
  const frame: ViewFrame = { dir: unit([0.3, 1, -0.2]), up: [0, 0, 1] }

  it('finds the direction and up a picture was taken from', () => {
    const got = viewFromPairs(pairsSeenFrom(frame), 1000)!
    expect(got).not.toBeNull()
    expect(angle(got.view.dir as V3, frame.dir as V3)).toBeLessThan(1e-6)
    // Up as the picture stands, square to the direction.
    const plane = new ViewPlane(frame)
    const up: V3 = [-plane.y[0], -plane.y[1], -plane.y[2]]
    // The picture is turned 0.2 radians in itself: up turns with it.
    expect(Math.abs(angle(got.view.up as V3, up) - (0.2 * 180) / Math.PI)).toBeLessThan(1e-6)
    expect(got.left).toEqual([])
    expect(got.miss).toBeLessThan(1e-9)
  })

  it('looks from the side the surface faces, a mirrored picture too', () => {
    const got = viewFromPairs(pairsSeenFrom(frame, true), 1000)!
    expect(angle(got.view.dir as V3, frame.dir as V3)).toBeLessThan(1e-6)
  })

  it('leaves out a pair that does not fit the rest', () => {
    const pairs = pairsSeenFrom(frame)
    pairs[4] = { ...pairs[4], picture: [pairs[4].picture[0] + 200, pairs[4].picture[1] - 150] }
    const got = viewFromPairs(pairs, 1000)!
    expect(got.left).toEqual([4])
    expect(angle(got.view.dir as V3, frame.dir as V3)).toBeLessThan(1e-6)
  })

  it('stays close for a picture with a little perspective', () => {
    // A camera 400 away: the near spots spread wider than the far.
    const plane = new ViewPlane(frame)
    const pairs = spots.map((p) => {
      const [x, y] = plane.at(p)
      const k = 400 / (400 - plane.depth(p))
      return { picture: [500 + 3 * k * x, 400 + 3 * k * y] as [number, number], model: p, facing: unit(p) }
    })
    const got = viewFromPairs(pairs, 1000)!
    expect(angle(got.view.dir as V3, frame.dir as V3)).toBeLessThan(5)
  })

  it('is taken before a view taken by hand, unless turned off', () => {
    const picture = { name: 'p.png', url: 'blob:p', rgba: new Uint8ClampedArray(4 * 1000 * 800), cols: 1000, rows: 800 }
    const pairs = pairsSeenFrom(frame).map((p) => ({ picture: [p.picture[0] / 1000, p.picture[1] / 800] as [number, number], model: p.model }))
    const taken: ViewFrame = { dir: [0, 0, -1], up: [0, 1, 0] }
    const screen = () => ({ dir: [1, 0, 0] as V3, up: [0, 0, 1] as V3 })
    useColorize.setState({ projViewFromPairs: true })
    const got = sheetView({ picture, pairs, view: taken }, null, screen)!
    expect(got.from).toBe('pairs')
    expect(angle(got.view.dir as V3, frame.dir as V3)).toBeLessThan(1e-6)
    expect(sheetView({ picture, pairs: pairs.slice(0, 3), view: taken }, null, screen)!.from).toBe('taken')
    expect(sheetView({ picture, pairs: pairs.slice(0, 3), view: null }, null, screen)!.from).toBe('screen')
    expect(sheetView({ picture, pairs: pairs.slice(0, 3), view: null }, null, null)).toBeNull()
    useColorize.setState({ projViewFromPairs: false })
    expect(sheetView({ picture, pairs, view: taken }, null, screen)!.from).toBe('taken')
    useColorize.setState({ projViewFromPairs: true })
  })

  it('works out nothing from too few pairs, or all on one flat face', () => {
    expect(viewFromPairs(pairsSeenFrom(frame).slice(0, 3), 1000)).toBeNull()
    const flat = spots.map((p): V3 => [p[0], p[1], 0])
    const plane = new ViewPlane(frame)
    const pairs = flat.map((p) => ({ picture: plane.at(p).map((c) => 400 + 3 * c) as [number, number], model: p }))
    expect(viewFromPairs(pairs, 1000)).toBeNull()
  })
})
