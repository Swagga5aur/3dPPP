// SPDX-License-Identifier: AGPL-3.0-only
// A picture laid onto a model that shows it — a figure painted from its
// drawing, a relief from its logo — by projecting it along a direction of
// view, the way a slide projector throws it onto whatever stands in front.
//
// The model is seen from that direction, flattened onto the plane across
// it; the picture is placed on that plane, and each place on the surface
// facing the view takes the colour of the picture where it falls.
//
// Placing the picture: with nothing to go by, it is fitted round the
// model's outline. Pairs of points — a spot on the picture and the same
// spot on the model — place it better, the more the better: one moves it,
// two turn and size it too, three may also skew it, and four or more bend
// it smoothly through every pair (a thin-plate spline), for a model that
// only roughly matches its picture.
//
// What is hidden behind another part of the model from that direction is
// found with a depth buffer, as a renderer finds it, and left as it was.
// Where the picture does not reach, or is see-through, the model keeps the
// colours it had; elsewhere its triangles are cut finer, as the brush cuts
// them, along the edges between the picture's colours.

import type { PaintNode, TrianglePaint, V3 } from '../../../src/paint/trianglePaint'
import type { PictureSampler } from './imagePlate'

/** A direction of view: `dir` from the eye into the scene, `up` the way up
 *  the picture stands. */
export interface ViewFrame {
  dir: V3
  up: V3
}

type V2 = [number, number]

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** The plane across a direction of view: a place's coordinates on it — x to
 *  the right, y down, as a picture counts them — and its depth, larger
 *  nearer the eye. */
export class ViewPlane {
  /** Right, and down, across the view. */
  readonly x: V3
  readonly y: V3
  /** Towards the eye. */
  readonly toEye: V3
  constructor(frame: ViewFrame) {
    this.toEye = unit([-frame.dir[0], -frame.dir[1], -frame.dir[2]])
    const up = unit(frame.up)
    // Up as the view stands it, square to the direction.
    const along = dot(up, this.toEye)
    let y: V3 = [up[0] - along * this.toEye[0], up[1] - along * this.toEye[1], up[2] - along * this.toEye[2]]
    if (Math.hypot(y[0], y[1], y[2]) < 1e-9) y = Math.abs(this.toEye[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]
    const upward = unit(y)
    this.x = unit(cross(upward, this.toEye))
    // Down the picture.
    this.y = [-upward[0], -upward[1], -upward[2]]
  }
  at(p: V3): V2 {
    return [dot(p, this.x), dot(p, this.y)]
  }
  depth(p: V3): number {
    return dot(p, this.toEye)
  }
}

/** A spot on the picture, in its pixels from the top left, and the same
 *  spot on the model, on the plane of view. */
export interface PicturePair {
  picture: V2
  model: V2
}

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Solve a square system, rows of `n + 1` (the right-hand side last), by
 *  elimination with partial pivoting; null when it has no single answer. */
function solve(rows: number[][]): number[] | null {
  const n = rows.length
  const scale = Math.max(1e-300, ...rows.flatMap((r) => r.slice(0, n).map(Math.abs)))
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[p][c])) p = r
    if (Math.abs(rows[p][c]) < 1e-12 * scale) return null
    ;[rows[c], rows[p]] = [rows[p], rows[c]]
    for (let r = c + 1; r < n; r++) {
      const f = rows[r][c] / rows[c][c]
      for (let k = c; k <= n; k++) rows[r][k] -= f * rows[c][k]
    }
  }
  const out = new Array<number>(n)
  for (let r = n - 1; r >= 0; r--) {
    let s = rows[r][n]
    for (let k = r + 1; k < n; k++) s -= rows[r][k] * out[k]
    out[r] = s / rows[r][r]
  }
  return out
}

/** How the plane of view maps to the picture's pixels, fitted to the pairs
 *  given — see the top of this file — round `box`, the model's outline on
 *  the plane, for want of pairs. */
export function fitPicture(pairs: readonly PicturePair[], box: Box, cols: number, rows: number): (m: V2) => V2 {
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2
  const w = Math.max(box.x1 - box.x0, 1e-9), h = Math.max(box.y1 - box.y0, 1e-9)
  // The model fitted inside the picture, centred: pixels to a unit.
  const k = Math.min(cols / w, rows / h)
  if (pairs.length === 0) return ([x, y]) => [cols / 2 + (x - cx) * k, rows / 2 + (y - cy) * k]
  if (pairs.length === 1) {
    const [p] = pairs
    const dx = p.picture[0] - (cols / 2 + (p.model[0] - cx) * k)
    const dy = p.picture[1] - (rows / 2 + (p.model[1] - cy) * k)
    return ([x, y]) => [cols / 2 + (x - cx) * k + dx, rows / 2 + (y - cy) * k + dy]
  }
  const similarity = (a: PicturePair, b: PicturePair) => {
    // As complex numbers: picture = s · model + t.
    const zr = b.model[0] - a.model[0], zi = b.model[1] - a.model[1]
    const qr = b.picture[0] - a.picture[0], qi = b.picture[1] - a.picture[1]
    const d = zr * zr + zi * zi || 1e-300
    const sr = (qr * zr + qi * zi) / d, si = (qi * zr - qr * zi) / d
    const tr = a.picture[0] - (sr * a.model[0] - si * a.model[1])
    const ti = a.picture[1] - (sr * a.model[1] + si * a.model[0])
    return ([x, y]: V2): V2 => [sr * x - si * y + tr, sr * y + si * x + ti]
  }
  if (pairs.length === 2) return similarity(pairs[0], pairs[1])
  // Three or more: in coordinates of the box's size, for a well-kept
  // system.
  const size = Math.max(w, h)
  const norm = ([x, y]: V2): V2 => [(x - cx) / size, (y - cy) / size]
  const ms = pairs.map((p) => norm(p.model))
  if (pairs.length === 3) {
    const affine = [0, 1].map((axis) => solve(ms.map((m, i) => [m[0], m[1], 1, pairs[i].picture[axis]])))
    if (!affine[0] || !affine[1]) return similarity(pairs[0], pairs[1])
    const [ax, ay] = affine as number[][]
    return (m) => {
      const [x, y] = norm(m)
      return [ax[0] * x + ax[1] * y + ax[2], ay[0] * x + ay[1] * y + ay[2]]
    }
  }
  // Four or more: a thin-plate spline through every pair — the smoothest
  // bend that meets them all, flat where nothing pulls it.
  const n = ms.length
  const U = (a: V2, b: V2) => {
    const r2 = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
    return r2 > 0 ? r2 * Math.log(r2) : 0
  }
  const weights = [0, 1].map((axis) => {
    const system: number[][] = []
    for (let i = 0; i < n; i++) system.push([...ms.map((m) => U(ms[i], m)), 1, ms[i][0], ms[i][1], pairs[i].picture[axis]])
    for (let j = 0; j < 3; j++) system.push([...ms.map((m) => (j === 0 ? 1 : m[j - 1])), 0, 0, 0, 0])
    return solve(system)
  })
  if (!weights[0] || !weights[1]) return similarity(pairs[0], pairs[1])
  const [wx, wy] = weights as number[][]
  return (m) => {
    const p = norm(m)
    let x = wx[n] + wx[n + 1] * p[0] + wx[n + 2] * p[1]
    let y = wy[n] + wy[n + 1] * p[0] + wy[n + 2] * p[1]
    for (let i = 0; i < n; i++) {
      const u = U(p, ms[i])
      x += wx[i] * u
      y += wy[i] * u
    }
    return [x, y]
  }
}

/** The nearest surface along the view at each cell of a grid over the
 *  plane — a renderer's depth buffer — to tell a place hidden behind
 *  another part of the model. */
export class DepthBuffer {
  readonly box: Box
  private readonly cell: number
  private readonly cols: number
  private readonly rows: number
  private readonly near: Float32Array
  private readonly slack: number

  constructor(positions: Float32Array, indices: Uint32Array, view: ViewPlane, resolution = 1024) {
    const vertices = positions.length / 3
    const flat = new Float64Array(vertices * 3)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, d0 = Infinity, d1 = -Infinity
    for (let v = 0; v < vertices; v++) {
      const p: V3 = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
      const [x, y] = view.at(p)
      const d = view.depth(p)
      flat[v * 3] = x
      flat[v * 3 + 1] = y
      flat[v * 3 + 2] = d
      x0 = Math.min(x0, x); x1 = Math.max(x1, x)
      y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      d0 = Math.min(d0, d); d1 = Math.max(d1, d)
    }
    this.box = { x0, y0, x1, y1 }
    this.cell = Math.max(x1 - x0, y1 - y0, 1e-9) / resolution
    this.cols = Math.max(1, Math.ceil((x1 - x0) / this.cell) + 1)
    this.rows = Math.max(1, Math.ceil((y1 - y0) / this.cell) + 1)
    this.near = new Float32Array(this.cols * this.rows).fill(-Infinity)
    this.slack = 3 * this.cell + 1e-4 * (d1 - d0)
    const triangles = Math.floor(indices.length / 3)
    for (let t = 0; t < triangles; t++) {
      const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
      const ax = (flat[a] - x0) / this.cell, ay = (flat[a + 1] - y0) / this.cell
      const bx = (flat[b] - x0) / this.cell, by = (flat[b + 1] - y0) / this.cell
      const cx = (flat[c] - x0) / this.cell, cy = (flat[c + 1] - y0) / this.cell
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
      const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), i1 = Math.min(this.cols - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))
      const j0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), j1 = Math.min(this.rows - 1, Math.floor(Math.max(ay, by, cy) - 0.5))
      let wrote = false
      if (Math.abs(area) > 1e-12) {
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const px = i + 0.5, py = j + 0.5
            const wa = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / area
            const wb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area
            const wc = 1 - wa - wb
            if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue
            const d = wa * flat[a + 2] + wb * flat[b + 2] + wc * flat[c + 2]
            const o = j * this.cols + i
            if (d > this.near[o]) this.near[o] = d
            wrote = true
          }
      }
      // A triangle smaller than a cell still stands in front of what is
      // behind it: it counts at the cell of its middle.
      if (!wrote) {
        const i = Math.min(this.cols - 1, Math.max(0, Math.floor((ax + bx + cx) / 3)))
        const j = Math.min(this.rows - 1, Math.max(0, Math.floor((ay + by + cy) / 3)))
        const d = Math.max(flat[a + 2], flat[b + 2], flat[c + 2])
        const o = j * this.cols + i
        if (d > this.near[o]) this.near[o] = d
      }
    }
    // Each cell takes the nearest of itself and its neighbours: a place on
    // a slope or an edge may fall in a cell its own triangle hardly covers,
    // and is to be measured against what is around it. Once, here, rather
    // than on every question.
    const across = new Float32Array(this.near.length)
    for (let j = 0; j < this.rows; j++)
      for (let i = 0; i < this.cols; i++) {
        const o = j * this.cols + i
        across[o] = Math.max(this.near[o], i > 0 ? this.near[o - 1] : -Infinity, i < this.cols - 1 ? this.near[o + 1] : -Infinity)
      }
    for (let j = 0; j < this.rows; j++)
      for (let i = 0; i < this.cols; i++) {
        const o = j * this.cols + i
        this.near[o] = Math.max(across[o], j > 0 ? across[o - this.cols] : -Infinity, j < this.rows - 1 ? across[o + this.cols] : -Infinity)
      }
  }

  /** Whether a place at (x, y) on the plane, at depth `d`, is the nearest
   *  surface there — or near enough to it. `slope` is how steeply the
   *  surface there climbs towards the eye, depth per unit across: the
   *  neighbouring cells each cell was measured against stand that much
   *  nearer on the same surface, which is not to hide it. */
  seenAt(x: number, y: number, d: number, slope = 0): boolean {
    const i = Math.min(this.cols - 1, Math.max(0, Math.floor((x - this.box.x0) / this.cell)))
    const j = Math.min(this.rows - 1, Math.max(0, Math.floor((y - this.box.y0) / this.cell)))
    return d >= this.near[j * this.cols + i] - this.slack - 3 * this.cell * slope
  }

  seen(m: V2, d: number): boolean {
    return this.seenAt(m[0], m[1], d)
  }
}

export interface Projection {
  view: ViewPlane
  /** The plane to the picture's pixels. */
  toPicture: (m: V2) => V2
  sampler: PictureSampler
  /** The palette's label for each of the sampler's, from 1; 0 unused. */
  labels: readonly number[]
  /** Hidden surfaces left as they were; null paints straight through, both
   *  sides of a thin part alike. */
  depth: DepthBuffer | null
  /** Only these triangles are painted — 1 for each — though the whole
   *  model still hides what is behind it; null for every triangle. */
  only?: Uint8Array | null
}

/** A surface turned further than this from the view — seen edge-on —
 *  takes no colour: it would be smeared along the view. */
const GRAZING = 0.08
/** The most cuts of a triangle along the picture's edges. */
const MAX_CUTS = 8

/** A place's label where the picture falls on it — KEEP where it is hidden,
 *  off the picture, see-through, or a colour left out — and a triangle's
 *  facing, NaN for one seen edge-on (or from behind, unless painting
 *  through). Shared by the laying and the vote of each part. */
export const KEEP = -1
export function pictureReader(paint: TrianglePaint, p: Projection) {
  const pos = paint.vertexPositions()
  const idx = paint.indices
  const cols = p.sampler.cols, rows = p.sampler.rows
  const [rx, ry, rz] = p.view.x, [dx, dy, dz] = p.view.y, [ex, ey, ez] = p.view.toEye
  const m: V2 = [0, 0]
  const labelAtXYZ = (x: number, y: number, z: number, slope: number): number => {
    m[0] = x * rx + y * ry + z * rz
    m[1] = x * dx + y * dy + z * dz
    if (p.depth && !p.depth.seenAt(m[0], m[1], x * ex + y * ey + z * ez, slope)) return KEEP
    const [px, py] = p.toPicture(m)
    if (!(px >= 0 && py >= 0 && px <= cols && py <= rows)) return KEEP
    const l = p.sampler.labelAt(px / cols, py / rows)
    // A colour mapped to 0 is left out — a background, say — as if
    // see-through.
    return l === 0 || !(p.labels[l] > 0) ? KEEP : p.labels[l]
  }
  const facingOf = (t: number): number => {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
    const n = cross([pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]])
    const f = dot(unit(n), p.view.toEye)
    return (p.depth ? f > GRAZING : Math.abs(f) > GRAZING) ? f : NaN
  }
  const slopeOf = (f: number) => Math.sqrt(Math.max(0, 1 - f * f)) / Math.max(Math.abs(f), GRAZING)
  return { labelAtXYZ, facingOf, slopeOf }
}

/** The picture's label at each triangle's middle, as `labels` maps it; 0
 *  where the picture says nothing — hidden, edge-on, off it or left out. */
export function triangleLabels(paint: TrianglePaint, p: Projection): Int32Array {
  const pos = paint.vertexPositions()
  const idx = paint.indices
  const { labelAtXYZ, facingOf, slopeOf } = pictureReader(paint, p)
  const out = new Int32Array(paint.triangles)
  for (let t = 0; t < paint.triangles; t++) {
    if (p.only && p.only[t] !== 1) continue
    const f = facingOf(t)
    if (Number.isNaN(f)) continue
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
    const l = labelAtXYZ(
      (pos[a] + pos[b] + pos[c]) / 3,
      (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3,
      (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3,
      slopeOf(f),
    )
    out[t] = l === KEEP ? 0 : l
  }
  return out
}

/** Lay the picture on the model. Returns the triangles whose colours
 *  changed. */
export function projectPicture(paint: TrianglePaint, p: Projection): number[] {
  const pos = paint.vertexPositions()
  const idx = paint.indices
  const [rx, ry, rz] = p.view.x, [dx, dy, dz] = p.view.y
  const { labelAtXYZ, facingOf, slopeOf } = pictureReader(paint, p)
  // Each corner read once, for the several triangles that share it, at the
  // steepest slope among them.
  const facings = new Float32Array(paint.triangles)
  const vertexSlope = new Float32Array(pos.length / 3)
  for (let t = 0; t < paint.triangles; t++) {
    const f = (facings[t] = facingOf(t))
    if (Number.isNaN(f)) continue
    const s = slopeOf(f)
    for (let c = 0; c < 3; c++) vertexSlope[idx[t * 3 + c]] = Math.max(vertexSlope[idx[t * 3 + c]], s)
  }
  const vertexLabel = new Int16Array(pos.length / 3)
  for (let v = 0; v < vertexLabel.length; v++) vertexLabel[v] = labelAtXYZ(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], vertexSlope[v])
  // Pixels to a unit of the plane, about the model's middle: how finely a
  // triangle is worth cutting.
  const box = p.depth?.box
  const mid: V2 = box ? [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2] : [0, 0]
  const a0 = p.toPicture(mid), a1 = p.toPicture([mid[0] + 1, mid[1]]), a2 = p.toPicture([mid[0], mid[1] + 1])
  const pixelsPerUnit = Math.max(Math.hypot(a1[0] - a0[0], a1[1] - a0[1]), Math.hypot(a2[0] - a0[0], a2[1] - a0[1]), 1e-12)

  const changed: number[] = []
  const firstLabel = (n: PaintNode): number => (typeof n === 'number' ? n : firstLabel(n[0]))
  for (let t = 0; t < paint.triangles; t++) {
    if (p.only && p.only[t] !== 1) continue
    const va = idx[t * 3], vb = idx[t * 3 + 1], vc = idx[t * 3 + 2]
    const ax = pos[va * 3], ay = pos[va * 3 + 1], az = pos[va * 3 + 2]
    const bx = pos[vb * 3], by = pos[vb * 3 + 1], bz = pos[vb * 3 + 2]
    const cx = pos[vc * 3], cy = pos[vc * 3 + 1], cz = pos[vc * 3 + 2]
    const facing = facings[t]
    if (Number.isNaN(facing)) continue
    const slope = slopeOf(facing)
    const la = vertexLabel[va], lb = vertexLabel[vb], lc = vertexLabel[vc]
    // Cut down to a pixel across, as the triangle is seen: the picture is
    // read between its pixels, so an edge within a piece is already smooth.
    const longest = Math.max(
      Math.hypot((bx - ax) * rx + (by - ay) * ry + (bz - az) * rz, (bx - ax) * dx + (by - ay) * dy + (bz - az) * dz),
      Math.hypot((cx - bx) * rx + (cy - by) * ry + (cz - bz) * rz, (cx - bx) * dx + (cy - by) * dy + (cz - bz) * dz),
      Math.hypot((ax - cx) * rx + (ay - cy) * ry + (az - cz) * rz, (ax - cx) * dx + (ay - cy) * dy + (az - cz) * dz),
    )
    const cuts = Math.max(0, Math.min(MAX_CUTS, Math.ceil(Math.log2(longest * pixelsPerUnit))))
    // A triangle under a pixel, its corners agreeing, takes their colour
    // without more reading; and one the picture misses at every corner, too
    // small for anything to lie inside, is left.
    if (cuts === 0 && la === lb && lb === lc) {
      if (la !== KEEP && paint.setNode(t, la)) changed.push(t)
      continue
    }
    const at = (w0: number, w1: number, w2: number) =>
      labelAtXYZ(w0 * ax + w1 * bx + w2 * cx, w0 * ay + w1 * by + w2 * cy, w0 * az + w1 * bz + w2 * cz, slope)
    // The pieces as the picture gives them; where it gives none, the pieces
    // the triangle had, kept whole. Corners are barycentric; their labels
    // are carried down, each place read once.
    const build = (had: PaintNode, a: V3, b: V3, c: V3, lA: number, lB: number, lC: number, d: number): PaintNode => {
      const ab: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
      const bc: V3 = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2, (b[2] + c[2]) / 2]
      const ca: V3 = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2, (c[2] + a[2]) / 2]
      const here = at((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3)
      const lAB = at(ab[0], ab[1], ab[2]), lBC = at(bc[0], bc[1], bc[2]), lCA = at(ca[0], ca[1], ca[2])
      const same = (l: number) => lA === l && lB === l && lC === l && lAB === l && lBC === l && lCA === l
      if (here === KEEP && same(KEEP)) return had
      if (here !== KEEP && same(here)) return here
      if (d >= cuts) return here === KEEP ? firstLabel(had) : here
      const kids = typeof had === 'number' ? [had, had, had, had] : had
      return [
        build(kids[0], a, ab, ca, lA, lAB, lCA, d + 1),
        build(kids[1], ab, b, bc, lAB, lB, lBC, d + 1),
        build(kids[2], ca, bc, c, lCA, lBC, lC, d + 1),
        build(kids[3], ab, bc, ca, lAB, lBC, lCA, d + 1),
      ]
    }
    const node = build(paint.node(t), [1, 0, 0], [0, 1, 0], [0, 0, 1], la, lb, lc, 0)
    if (paint.setNode(t, node)) changed.push(t)
  }
  return changed
}
