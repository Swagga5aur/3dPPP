// SPDX-License-Identifier: AGPL-3.0-only
// The direction a picture was taken from, worked out from its pairs — a spot
// on the picture and the same spot on the model — rather than by turning the
// view to match it by eye.
//
// The picture is taken as a far-off camera sees the model (an affine
// camera): each pixel is a fixed linear map of the place on the model, plus
// a shift. Four pairs or more, not all on one flat side of the model, fix
// that map by least squares. Its two rows are the picture's right and down
// as directions on the model, and square to both is the direction it looks
// along. Whatever skew or stretch the map has besides lies across the view,
// where the pairs bend the picture to fit anyway (pictureMapping.fitPicture).
//
// A close-up picture's perspective is not followed: its pairs fit less
// well, and the direction comes out as an average over them.

import type { ViewFrame } from './pictureMapping'
import { symmetricEigen } from '../../../src/paint/eigen'
import type { V3 } from '../../../src/paint/trianglePaint'

type V2 = [number, number]

/** The fewest pairs a direction is worked out from. */
export const VIEW_PAIRS_MIN = 4

/** The model's spots thinner than this across their least spread, as a
 *  share of their most — all on a face, a relief — fix no direction: any
 *  tilt about the face would fit them as well. */
const FLAT = 0.08

/** A pair fitting worse than this many times the middle pair's miss, and by
 *  more than FAR of the picture's diagonal, is taken for a slip of the
 *  mouse and left out, a quarter of them at most. */
const OUTLIER = 3
const FAR = 0.02

export interface ViewPair {
  /** The spot on the picture, in its pixels. */
  picture: V2
  /** The same spot on the model. */
  model: V3
  /** The way the model's surface faces there, if known: tells a mirrored
   *  picture from one taken the right way round. */
  facing?: V3 | null
}

export interface PairView {
  view: ViewFrame
  /** The pairs it was worked out from, and those left out as not fitting
   *  the rest — their places in the list given. */
  used: number[]
  left: number[]
  /** How far the pairs used miss the fit, root mean square, as a share of
   *  the picture's diagonal. */
  miss: number
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3) => Math.hypot(a[0], a[1], a[2])

/** The affine camera through the pairs at `use`: each pixel row of the map
 *  and its shift, and each pair's miss in pixels; null when the spots on
 *  the model are too flat to fix it. */
function fitCamera(pairs: readonly ViewPair[], use: readonly number[]): { rows: [V3, V3]; miss: number[] } | null {
  const n = use.length
  const mid: V3 = [0, 0, 0]
  const pmid: V2 = [0, 0]
  for (const i of use) {
    for (let k = 0; k < 3; k++) mid[k] += pairs[i].model[k] / n
    pmid[0] += pairs[i].picture[0] / n
    pmid[1] += pairs[i].picture[1] / n
  }
  const cov = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]
  const towards: [V3, V3] = [
    [0, 0, 0],
    [0, 0, 0],
  ]
  for (const i of use) {
    const d: V3 = [pairs[i].model[0] - mid[0], pairs[i].model[1] - mid[1], pairs[i].model[2] - mid[2]]
    const q: V2 = [pairs[i].picture[0] - pmid[0], pairs[i].picture[1] - pmid[1]]
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) cov[r][c] += d[r] * d[c]
      towards[0][r] += d[r] * q[0]
      towards[1][r] += d[r] * q[1]
    }
  }
  const { values, vectors } = symmetricEigen(cov)
  const most = Math.max(...values)
  const least = Math.min(...values)
  if (!(most > 0) || Math.sqrt(Math.max(0, least) / most) < FLAT) return null
  // cov⁻¹ · towards, through the eigenvectors.
  const rows = towards.map((b) => {
    const out: V3 = [0, 0, 0]
    for (let e = 0; e < 3; e++) {
      const along = (vectors[0][e] * b[0] + vectors[1][e] * b[1] + vectors[2][e] * b[2]) / values[e]
      for (let k = 0; k < 3; k++) out[k] += along * vectors[k][e]
    }
    return out
  }) as [V3, V3]
  const miss = use.map((i) => {
    const d: V3 = [pairs[i].model[0] - mid[0], pairs[i].model[1] - mid[1], pairs[i].model[2] - mid[2]]
    return Math.hypot(dot(rows[0], d) - (pairs[i].picture[0] - pmid[0]), dot(rows[1], d) - (pairs[i].picture[1] - pmid[1]))
  })
  return { rows, miss }
}

const median = (xs: readonly number[]) => {
  const s = xs.slice().sort((a, b) => a - b)
  const h = s.length >> 1
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2
}

/** The direction the picture looks along, and its up, from its pairs; null
 *  with fewer than VIEW_PAIRS_MIN, or their spots on the model all on one
 *  flat side, or on one line across the picture. `diagonal` is the
 *  picture's, in pixels. */
export function viewFromPairs(pairs: readonly ViewPair[], diagonal: number): PairView | null {
  if (pairs.length < VIEW_PAIRS_MIN) return null
  let use = pairs.map((_, i) => i)
  const left: number[] = []
  let fit = fitCamera(pairs, use)
  if (!fit) return null
  // A slip of the mouse pulls a least-squares fit all its way: the worst
  // pair, far worse than the rest, goes, and the rest are fitted again.
  const mostLeft = Math.floor(pairs.length / 4)
  while (left.length < mostLeft && use.length > VIEW_PAIRS_MIN) {
    let worst = 0
    fit.miss.forEach((m, k) => {
      if (m > fit!.miss[worst]) worst = k
    })
    if (!(fit.miss[worst] > OUTLIER * median(fit.miss) && fit.miss[worst] > FAR * diagonal)) break
    const without = use.filter((_, k) => k !== worst)
    const again = fitCamera(pairs, without)
    if (!again) break
    left.push(use[worst])
    use = without
    fit = again
  }
  const [right, down] = fit.rows
  const across = cross(right, down)
  // The picture's right and down along one line on the model: no direction.
  if (norm(across) < 0.05 * norm(right) * norm(down)) return null
  let dir: V3 = [across[0] / norm(across), across[1] / norm(across), across[2] / norm(across)]
  // A picture's right, down and the way it looks make a right-handed set
  // (pictureMapping.ViewPlane), so the cross product looks into the model —
  // unless the picture is mirrored. The surface at the pairs faces the eye
  // in the picture: if it mostly faces away, the picture was mirrored, and
  // it is looked at from the other side.
  let facing = 0
  for (const i of use) {
    const f = pairs[i].facing
    if (f && norm(f) > 0) facing -= dot(f, dir) / norm(f)
  }
  if (facing < 0) dir = [-dir[0], -dir[1], -dir[2]]
  const upish: V3 = [-down[0], -down[1], -down[2]]
  const along = dot(upish, dir)
  const up: V3 = [upish[0] - along * dir[0], upish[1] - along * dir[1], upish[2] - along * dir[2]]
  const upLength = norm(up)
  const miss = Math.sqrt(fit.miss.reduce((s, m) => s + m * m, 0) / fit.miss.length) / Math.max(diagonal, 1e-9)
  return {
    view: { dir, up: [up[0] / upLength, up[1] / upLength, up[2] / upLength] },
    used: use,
    left: left.sort((a, b) => a - b),
    miss,
  }
}
