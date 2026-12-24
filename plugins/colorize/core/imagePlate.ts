// SPDX-License-Identifier: AGPL-3.0-only
// A flat part made from a picture: a plate of the size asked, its top
// painted in the picture's colours brought down to a few — as many as there
// are filaments to print it in.
//
// The top is a coarse grid, a cell to a few of the picture's pixels, and its
// triangles are cut finer, as the brush cuts them, only where a colour
// boundary crosses them. The picture is read between its pixels too (see
// PictureSampler), so a boundary follows a smooth line rather than the
// pixels' staircase, and the plate holds far fewer triangles than a pixel
// each would make.
//
// The plate is a mesh of its own, opened as the scan, so the workspace's
// tools work on it as on any scan: painted over by hand, kept in a project,
// exported as a 3MF in its colours. Its paint is laid on by where each of
// its triangles lies, not by their order, since opening a mesh may number
// them anew and move it to the origin.

import { hexToRgb, type Hex } from '../../../src/paint/palette'
import type { PaintNode, TrianglePaint } from '../../../src/paint/trianglePaint'

export interface PlateImage {
  /** The picture's pixels across and down. */
  cols: number
  rows: number
  /** Each pixel's label, row by row from the top: 0 for one left bare — a
   *  see-through pixel — or k for `palette[k − 1]`. */
  labels: Uint8Array
  palette: Hex[]
}

/** A pixel more see-through than this is left bare. */
const OPAQUE = 128

/** How far apart two colours look: red, green and blue weighed roughly as
 *  the eye weighs them, which keeps a dark blue apart from a black. */
export function colourDistance(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db
}

/** The place in `palette` of the colour nearest `to`. */
export function nearestColour(to: Hex, palette: readonly Hex[]): number {
  const rgb = (h: Hex) => hexToRgb(h) ?? [0, 0, 0]
  const [r, g, b] = rgb(to)
  let best = 0, bestD = Infinity
  palette.forEach((h, i) => {
    const [r2, g2, b2] = rgb(h)
    const d = colourDistance(r, g, b, r2, g2, b2)
    if (d < bestD) [best, bestD] = [i, d]
  })
  return best
}

const hex = (r: number, g: number, b: number): Hex =>
  ('#' + ((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1)) as Hex

/** The picture's colours brought down to at most `count`, by k-means over
 *  its distinct colours, each weighed by how many pixels wear it. Started
 *  the same way every time: the most common colour, then each next the one
 *  furthest from those chosen, weighed by how common it is. */
export function quantise(rgba: Uint8Array | Uint8ClampedArray, cols: number, rows: number, count: number): PlateImage {
  const n = cols * rows
  const k = Math.max(1, Math.min(255, Math.floor(count)))
  // The distinct colours, and how many pixels wear each.
  const index = new Map<number, number>()
  const colours: number[] = []
  const weights: number[] = []
  const pixelColour = new Int32Array(n).fill(-1)
  for (let i = 0; i < n; i++) {
    if (rgba[i * 4 + 3] < OPAQUE) continue
    const key = (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]
    let c = index.get(key)
    if (c === undefined) {
      c = colours.length
      index.set(key, c)
      colours.push(key)
      weights.push(0)
    }
    weights[c]++
    pixelColour[i] = c
  }
  const { palette, labelOf } = gatherColours(colours, weights, k)
  const labels = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (pixelColour[i] >= 0) labels[i] = labelOf[pixelColour[i]]
  return { cols, rows, labels, palette }
}

/** The picture's different colours, and how many pixels wear each. */
export function pictureColours(rgba: Uint8Array | Uint8ClampedArray): { rgb: number[]; weights: number[] } {
  const count = new Map<number, number>()
  for (let o = 0; o < rgba.length; o += 4) {
    if (rgba[o + 3] < OPAQUE) continue
    const key = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2]
    count.set(key, (count.get(key) ?? 0) + 1)
  }
  return { rgb: [...count.keys()], weights: [...count.values()] }
}

/** Different colours (0xRRGGBB), each of a weight, brought down to at most
 *  `count`, the most common first, and the label of each colour given: its
 *  place among them, from 1. How, quantise says. */
export function gatherColours(colours: readonly number[], weights: readonly number[], count: number): { palette: Hex[]; labelOf: Uint8Array } {
  const k = Math.max(1, Math.min(255, Math.floor(count)))
  const m = colours.length
  if (m === 0) return { palette: [], labelOf: new Uint8Array(0) }
  const R = colours.map((c) => (c >> 16) & 255), G = colours.map((c) => (c >> 8) & 255), B = colours.map((c) => c & 255)

  const centres: [number, number, number][] = []
  let first = 0
  for (let c = 1; c < m; c++) if (weights[c] > weights[first]) first = c
  centres.push([R[first], G[first], B[first]])
  const near = new Float64Array(m).fill(Infinity)
  while (centres.length < Math.min(k, m)) {
    const [cr, cg, cb] = centres[centres.length - 1]
    let best = -1, bestScore = 0
    for (let c = 0; c < m; c++) {
      near[c] = Math.min(near[c], colourDistance(R[c], G[c], B[c], cr, cg, cb))
      const score = near[c] * weights[c]
      if (score > bestScore) {
        bestScore = score
        best = c
      }
    }
    if (best < 0) break
    centres.push([R[best], G[best], B[best]])
  }

  const owner = new Int32Array(m).fill(-1)
  for (let round = 0; round < 30; round++) {
    let moved = false
    for (let c = 0; c < m; c++) {
      let best = 0, bestD = Infinity
      for (let j = 0; j < centres.length; j++) {
        const d = colourDistance(R[c], G[c], B[c], centres[j][0], centres[j][1], centres[j][2])
        if (d < bestD) {
          bestD = d
          best = j
        }
      }
      if (owner[c] !== best) moved = true
      owner[c] = best
    }
    const sums = centres.map(() => [0, 0, 0, 0])
    for (let c = 0; c < m; c++) {
      const s = sums[owner[c]]
      s[0] += R[c] * weights[c]
      s[1] += G[c] * weights[c]
      s[2] += B[c] * weights[c]
      s[3] += weights[c]
    }
    sums.forEach((s, j) => {
      if (s[3] > 0) centres[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]
    })
    if (!moved) break
  }

  // The colours used, most common first, numbered from 1.
  const used = centres.map((_, j) => ({ j, weight: 0 }))
  for (let c = 0; c < m; c++) used[owner[c]].weight += weights[c]
  const order = used.filter((u) => u.weight > 0).sort((a, b) => b.weight - a.weight)
  const place = new Uint8Array(centres.length)
  order.forEach((u, i) => (place[u.j] = i + 1))
  return { palette: order.map((u) => hex(...centres[u.j])), labelOf: Uint8Array.from(owner, (j) => place[j]) }
}

/** A closed plate `width` × `depth` × `thickness`, lying on z = 0, its top
 *  a grid of `cols` × `rows` cells of two triangles each, the first row of
 *  cells at the far side (largest y) — the top of the picture. The bottom
 *  is a grid too, and the sides strips, so every edge meets two triangles. */
export function plateMesh(cols: number, rows: number, width: number, depth: number, thickness: number): { positions: Float32Array; indices: Uint32Array } {
  const per = (cols + 1) * (rows + 1)
  const positions = new Float32Array(per * 2 * 3)
  for (let layer = 0; layer < 2; layer++) {
    const z = layer === 0 ? thickness : 0
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const v = layer * per + j * (cols + 1) + i
        positions[v * 3] = (i / cols) * width
        positions[v * 3 + 1] = depth - (j / rows) * depth
        positions[v * 3 + 2] = z
      }
  }
  const at = (layer: number, i: number, j: number) => layer * per + j * (cols + 1) + i
  const indices: number[] = []
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      // Rows run down the picture, towards −y: wound to face +z on top,
      // −z below.
      const a = at(0, i, j), b = at(0, i + 1, j), c = at(0, i + 1, j + 1), d = at(0, i, j + 1)
      indices.push(a, c, b, a, d, c)
      const a2 = at(1, i, j), b2 = at(1, i + 1, j), c2 = at(1, i + 1, j + 1), d2 = at(1, i, j + 1)
      indices.push(a2, b2, c2, a2, c2, d2)
    }
  // The sides, walked round the rim so each faces out.
  const rim: [number, number][] = []
  for (let i = 0; i < cols; i++) rim.push([i, 0])
  for (let j = 0; j < rows; j++) rim.push([cols, j])
  for (let i = cols; i > 0; i--) rim.push([i, rows])
  for (let j = rows; j > 0; j--) rim.push([0, j])
  for (let r = 0; r < rim.length; r++) {
    const [i0, j0] = rim[r]
    const [i1, j1] = rim[(r + 1) % rim.length]
    const t0 = at(0, i0, j0), t1 = at(0, i1, j1), b0 = at(1, i0, j0), b1 = at(1, i1, j1)
    indices.push(t0, t1, b1, t0, b1, b0)
  }
  return { positions, indices: Uint32Array.from(indices) }
}

/** The picture's label at any place on it, not only at a pixel: the colour
 *  there blended from the four pixels round it, then the nearest of the
 *  palette's. A boundary between two colours runs where the blend crosses
 *  from nearer one to nearer the other — a smooth line through the pixels,
 *  not their staircase. */
export class PictureSampler {
  constructor(
    private readonly rgba: Uint8Array | Uint8ClampedArray,
    readonly cols: number,
    readonly rows: number,
    palette: readonly Hex[],
    /** What each of the palette's colours is labelled: its place, from 1,
     *  unless given — a shade the label of the colour it is joined to, one
     *  left out 0. */
    private readonly labels?: readonly number[],
  ) {
    this.rgb = palette.map((h) => {
      const n = parseInt(h.slice(1), 16)
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    })
  }
  private readonly rgb: number[][]

  /** The label at (u, v): u across the picture from its left, v down from
   *  its top, each 0 to 1. */
  labelAt(u: number, v: number): number {
    const x = Math.min(this.cols - 1, Math.max(0, u * this.cols - 0.5))
    const y = Math.min(this.rows - 1, Math.max(0, v * this.rows - 0.5))
    const i0 = Math.floor(x), j0 = Math.floor(y)
    const i1 = Math.min(this.cols - 1, i0 + 1), j1 = Math.min(this.rows - 1, j0 + 1)
    const fx = x - i0, fy = y - j0
    const px = this.rgba
    // Blended by weight of see-through-ness too, so a colour beside a
    // see-through pixel keeps its own hue rather than greying out.
    let r = 0, g = 0, b = 0, a = 0
    const take = (i: number, j: number, w: number) => {
      const o = (j * this.cols + i) * 4
      const wa = w * px[o + 3]
      r += px[o] * wa
      g += px[o + 1] * wa
      b += px[o + 2] * wa
      a += wa
    }
    take(i0, j0, (1 - fx) * (1 - fy))
    take(i1, j0, fx * (1 - fy))
    take(i0, j1, (1 - fx) * fy)
    take(i1, j1, fx * fy)
    if (a < OPAQUE) return 0
    r /= a
    g /= a
    b /= a
    let best = 0, bestD = Infinity
    for (let k = 0; k < this.rgb.length; k++) {
      const d = colourDistance(r, g, b, this.rgb[k][0], this.rgb[k][1], this.rgb[k][2])
      if (d < bestD) {
        bestD = d
        best = k + 1
      }
    }
    return best > 0 && this.labels ? this.labels[best - 1] : best
  }
}

/** The plate as opened: where each vertex lies on the picture, and which
 *  triangles make its top — found by where they lie within the plate's
 *  bounds, whatever their order or the plate's place. */
function plateFrame(positions: Float32Array, indices: Uint32Array) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let v = 0; v < positions.length; v += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], positions[v + k])
      hi[k] = Math.max(hi[k], positions[v + k])
    }
  const midZ = (lo[2] + hi[2]) / 2
  const flat = (hi[2] - lo[2]) * 0.01
  return {
    uv: (v: number): [number, number] => [(positions[v * 3] - lo[0]) / (hi[0] - lo[0] || 1), (hi[1] - positions[v * 3 + 1]) / (hi[1] - lo[1] || 1)],
    /** On the top: above the middle, and flat — not a side's upper half. */
    isTop: (t: number) => {
      const a = indices[t * 3] * 3 + 2, b = indices[t * 3 + 1] * 3 + 2, c = indices[t * 3 + 2] * 3 + 2
      return (positions[a] + positions[b] + positions[c]) / 3 > midZ && Math.abs(positions[a] - positions[b]) + Math.abs(positions[b] - positions[c]) <= flat
    },
  }
}

/** Paint a plate's top from a picture: each triangle of the top cut into
 *  quarters, and those again, down to `depth` cuts, wherever the picture's
 *  colours change across it — tried at its corners, the middles of its
 *  edges and its own middle — and each piece left whole taking the label
 *  at its middle. With `from`, only where the top wears that label now, and
 *  only where the picture gives one: the rest keeps what is painted on it.
 *  Returns the triangles painted. */
export function paintPlate(paint: TrianglePaint, sampler: PictureSampler, depth: number, from?: number): number[] {
  const indices = paint.indices
  const frame = plateFrame(paint.vertexPositions(), indices)
  type UV = [number, number]
  const mid = (p: UV, q: UV): UV => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  const at = (p: UV) => sampler.labelAt(p[0], p[1])
  const build = (a: UV, b: UV, c: UV, d: number): PaintNode => {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
    const centre: UV = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]
    const label = at(centre)
    if (d >= depth) return label
    if ([a, b, c, ab, bc, ca].every((p) => at(p) === label)) return label
    // As trianglePaint's quarters: corners a, b, c, then the middle.
    return [build(a, ab, ca, d + 1), build(ab, b, bc, d + 1), build(ca, bc, c, d + 1), build(ab, bc, ca, d + 1)]
  }
  // Both cut into the same quarters, whichever is cut finer.
  const over = (now: PaintNode, next: PaintNode): PaintNode => {
    if (typeof now === 'number') {
      if (now !== from) return now
      return typeof next === 'number' ? next || now : next.map((n) => over(now, n))
    }
    return now.map((n, i) => over(n, typeof next === 'number' ? next : next[i]))
  }
  const changed: number[] = []
  for (let t = 0; t < paint.triangles; t++) {
    if (!frame.isTop(t)) continue
    const laid = build(frame.uv(indices[t * 3]), frame.uv(indices[t * 3 + 1]), frame.uv(indices[t * 3 + 2]), 0)
    const node = from === undefined ? laid : over(paint.node(t), laid)
    if (paint.setNode(t, node)) changed.push(t)
  }
  return changed
}
