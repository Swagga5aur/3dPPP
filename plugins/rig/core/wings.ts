// SPDX-License-Identifier: AGPL-3.0-only
// The parts of a model that look like wings: thin, and broad both ways, as an
// arm or a horn is not. An ear, a fin or a flame can look the same, so these
// are only offered; which of them are wings is for the user to say.
//
// The body is opened with a ball: what no ball that fits inside it covers is
// its thin parts, and each piece of those is measured.

import { symmetricEigen } from '../../../src/paint/eigen'
import type { Vec3 } from '../../../src/core/types'
import { AIR, fillBody, waysOf, type Body } from './body'
import { across, sidesOf } from './mirror'

/** What is to be done with a part: a wing is one limb from its root to its
 *  tip; `limbs` takes it as any other part, `none` puts no joints in it. */
export type WingKind = 'wing' | 'limbs' | 'none'

export interface WingPart {
  /** Its cells in the body. */
  cells: number[]
  /** The joints of a wing here: where it leaves the body, halfway, its tip. */
  joints: [Vec3, Vec3, Vec3]
  /** The cell nearest its root. */
  root: number
  /** What it is most likely. */
  guess: WingKind
}

/** The ball is this share of the body's greatest depth, and at least so many
 *  cells. */
const BALL = 0.3
const LEAST_BALL = 2.5
/** A wing is this many times as broad as it is thick, */
const BROAD = 5
/** as broad as this share of the model, and as long as this one. */
const BREADTH = 0.09
const LENGTH = 0.2
/** and no more than this share of its breadth out of the flat: a face is a
 *  thin shell too, but goes round. */
const FLAT = 0.45
/** The most parts offered. */
export const MOST_WINGS = 8

/** The cells the model is looked over in, here and for the skeleton. */
export const SHAPE_CELLS = 2.5e5

/** How deep inside each cell is, in cells: swept forward and back. */
export function depthOf(body: Body): Float32Array {
  const { kind } = body, ways = waysOf(body)
  const deep = new Float32Array(kind.length)
  for (let c = 0; c < kind.length; c++) deep[c] = kind[c] === AIR ? 0 : Infinity
  const before = ways.filter((w) => w.on < 0), after = ways.filter((w) => w.on > 0)
  for (let c = 0; c < kind.length; c++) if (deep[c] > 0) for (const w of before) deep[c] = Math.min(deep[c], deep[c + w.on] + w.long)
  for (let c = kind.length - 1; c >= 0; c--) if (deep[c] > 0) for (const w of after) deep[c] = Math.min(deep[c], deep[c + w.on] + w.long)
  return deep
}

export function wingsOf(body: Body, deep: Float32Array): WingPart[] {
  const { lo, h, nx, ny, nz, kind } = body, nxy = nx * ny
  const ways = waysOf(body)
  const at = (c: number): Vec3 => [c % nx, Math.floor((c % nxy) / nx), Math.floor(c / nxy)]
  const place = (p: Vec3): Vec3 => [lo[0] + (p[0] + 0.5) * h, lo[1] + (p[1] + 0.5) * h, lo[2] + (p[2] + 0.5) * h]
  let deepest = 0
  for (const d of deep) if (d > deepest) deepest = d
  const ball = Math.max(LEAST_BALL, BALL * deepest)
  if (deepest <= ball) return []

  // The thick: within a ball of some place that deep. Outward from those
  // places by steps, as far as the ball goes and a little over.
  const thick = new Float32Array(kind.length).fill(Infinity)
  const queue: number[] = []
  for (let c = 0; c < kind.length; c++) if (deep[c] >= ball) {
    thick[c] = 0
    queue.push(c)
  }
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]
    for (const w of ways) {
      const to = thick[c] + w.long
      if (kind[c + w.on] === AIR || to >= thick[c + w.on] || to > ball + 1) continue
      thick[c + w.on] = to
      queue.push(c + w.on)
    }
  }

  const size = Math.hypot(nx - 5, ny - 5, nz - 5)
  const sides = sidesOf(body, 0.8)
  const seen = new Uint8Array(kind.length)
  const parts: (WingPart & { middle: Vec3; counts: number })[] = []
  for (let first = 0; first < kind.length; first++) {
    if (seen[first] || kind[first] === AIR || thick[first] < Infinity) continue
    const all = [first]
    seen[first] = 1
    for (let i = 0; i < all.length; i++) for (const w of ways) {
      const u = all[i] + w.on
      if (seen[u] || kind[u] === AIR || thick[u] < Infinity) continue
      seen[u] = 1
      all.push(u)
    }
    if (all.length < 30) continue
    // Two wings that meet behind the back are two.
    const right = sides ? all.filter((c) => place(at(c))[sides.axis] > sides.at) : []
    const halves = right.length > 0.3 * all.length && right.length < 0.7 * all.length && spread(right.map(at)) ? [right, all.filter((c) => place(at(c))[sides!.axis] <= sides!.at)] : [all]
    for (const cells of halves) {
      const part = measured(cells)
      if (part) parts.push(part)
    }
  }
  parts.sort((a, b) => b.counts - a.counts)
  // A pair is most likely wings; one alone, in the middle, a flame or a fin.
  // On a model with no two sides that is not known, and a limb is a limb.
  return parts.slice(0, MOST_WINGS).map(({ middle, counts: _, ...part }, i, all) => {
    if (!sides) return { ...part, guess: 'limbs' }
    const like = across(sides, place(middle))
    const pair = parts.some((q, k) => k !== i && k < all.length && Math.hypot(...minus(place(q.middle), like)) < 1.5 * sides.near)
    return { ...part, guess: pair ? 'wing' : 'limbs' }
  })

  /** Whether half of a part is a wing's worth on its own side, not one thing
   *  lying over the middle. */
  function spread(half: Vec3[]): boolean {
    if (half.length < 30 || !sides) return false
    const mean = half.reduce((s, p) => s + p[sides.axis], 0) / half.length
    return Math.abs(lo[sides.axis] + (mean + 0.5) * h - sides.at) > 0.1 * size * h
  }

  function measured(cells: number[]) {
    const p = cells.map(at), middle = [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length) as Vec3
    const cov = [0, 1, 2].map((i) => [0, 1, 2].map((j) => p.reduce((s, q) => s + (q[i] - middle[i]) * (q[j] - middle[j]), 0) / p.length))
    const spreads = eigenvalues(cov).sort((a, b) => b - a).map((x) => Math.sqrt(12 * Math.max(0, x)))
    // As a slab would be with as much in it; its thickness from how deep it
    // is, which a curved one does not blur.
    const depth = cells.reduce((s, c) => s + deep[c], 0) / cells.length
    const through = Math.max(1, 3 * depth - 2)
    const [long, broad, out] = spreads
    if (out > FLAT * broad || broad < BROAD * through || broad < BREADTH * size || long < LENGTH * size) return null
    // A ring or a net is broad and has little in it.
    if (cells.length < 0.25 * long * broad) return null

    // From where it leaves the body, along it.
    const own = new Set(cells), far = new Map<number, number>(), line: number[] = []
    for (const c of cells) if (ways.some((w) => kind[c + w.on] !== AIR && !own.has(c + w.on))) {
      far.set(c, 0)
      line.push(c)
    }
    if (line.length === 0) return null
    const rootAt = mean(line.map(at))
    for (let i = 0; i < line.length; i++) for (const w of ways) {
      const u = line[i] + w.on, to = far.get(line[i])! + w.long
      if (!own.has(u) || to >= (far.get(u) ?? Infinity) - 1e-6) continue
      far.set(u, to)
      line.push(u)
    }
    const root = nearest(cells.filter((c) => far.get(c) === 0), rootAt)
    // The tip is what is furthest from the root, not from the seam: a wing
    // seamed along the back ends far out, not at its trailing edge.
    let tip = root, most = 0
    for (const c of cells) {
      const d = Math.hypot(...minus(at(c), rootAt))
      if (d > most) [tip, most] = [c, d]
    }
    // Halfway: the middle of what lies about as far out as half the way.
    const u = minus(at(tip), rootAt)
    const half = cells.filter((c) => {
      const w = minus(at(c), rootAt)
      return Math.abs((w[0] * u[0] + w[1] * u[1] + w[2] * u[2]) / (most * most) - 0.5) < 0.08
    })
    const knee = half.length > 0 ? at(nearest(half, mean(half.map(at)))) : (rootAt.map((x, k) => (x + at(tip)[k]) / 2) as Vec3)
    const end = at(tip).map((x, k) => x + 0.06 * (rootAt[k] - x)) as Vec3
    return { cells, root, joints: [place(at(root)), place(knee), place(at(nearest(cells, end)))] as WingPart['joints'], guess: 'wing' as WingKind, middle, counts: long * broad }
  }
  function nearest(cells: number[], p: Vec3): number {
    let best = cells[0], d = Infinity
    for (const c of cells) {
      const o = Math.hypot(...minus(at(c), p))
      if (o < d) [best, d] = [c, o]
    }
    return best
  }
}

const eigenvalues = (cov: number[][]): number[] => symmetricEigen(cov as never).values as unknown as number[]
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mean = (list: Vec3[]): Vec3 => [0, 1, 2].map((k) => list.reduce((s, p) => s + p[k], 0) / list.length) as Vec3

/** The parts of a model offered as wings: which of them each vertex is in,
 *  counted from 1, and what each most likely is. */
export interface WingsFound {
  at: Uint8Array
  guess: WingKind[]
}

export function findWings(positions: Float32Array, indices: Uint32Array, cells = SHAPE_CELLS): WingsFound {
  const n = positions.length / 3, out = new Uint8Array(n)
  if (indices.length === 0) return { at: out, guess: [] }
  const body = fillBody(positions, indices, cells), parts = wingsOf(body, depthOf(body))
  const { lo, h, nx, ny } = body
  const of = new Uint8Array(body.kind.length)
  parts.forEach((p, i) => p.cells.forEach((c) => (of[c] = i + 1)))
  for (let v = 0; v < n; v++) out[v] = of[Math.floor((positions[v * 3] - lo[0]) / h) + nx * Math.floor((positions[v * 3 + 1] - lo[1]) / h) + nx * ny * Math.floor((positions[v * 3 + 2] - lo[2]) / h)]
  return { at: out, guess: parts.map((p) => p.guess) }
}
