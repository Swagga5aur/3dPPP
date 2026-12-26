// SPDX-License-Identifier: AGPL-3.0-only
// Parts of a scan told apart by the grooves and creases between them: the
// cuff where a glove meets a sleeve, the seam of a casting, the inside
// corner of a bracket. A click takes the part it lands on, up to the bottom
// of the groove around it.
//
// Where two parts meet the surface folds inward — it is concave there, a
// valley across the seam — and stays flat or bulges out on the parts
// themselves. Each edge between two triangles says how much it folds, as
// the angle between their normals over the distance between their middles:
// a curvature, positive where it folds inward. Each triangle takes the most
// of its edges' — a groove bends across it and not along it, so a mean
// would halve it — and that is smoothed over the width of the grooves sought,
// so the noise of a scan's surface averages out while a groove stays one.
// A triangle bending inward more than one over the groove radius set lies
// in a seam.
//
// Edges folding by more than CREASE_DEGREES are creases, and are left out of
// the curvature: an inward one is a boundary of its own — the inside corner
// of a CAD export, two triangles to a face, which no smoothing would find —
// and an outward one is the edge of a face of a part, not a seam.
//
// A part is the triangles reached from the one clicked without crossing a
// seam or an inward crease, and then the seam's triangles on its side: the
// way up from the part to the bottom of the groove, climbing while the
// curvature rises — so the boundary lies along the groove's deepest line,
// where the two parts meet.

import { edgeNeighbours, faceNormals } from './trianglePaint'
import { Queue } from './spread'

/** An edge folding further than this, degrees, is a crease. */
export const CREASE_DEGREES = 30
/** The most rounds of smoothing — a broad groove on a dense scan is sought
 *  no wider than this many triangles allow. */
const MAX_ROUNDS = 40
/** How much dearer a step across a groove is, splitting a part between
 *  colours, for a groove folding as much as a seam does: enough that the
 *  colours go round a faint groove rather than over it. */
const SPLIT_GROOVE = 40
/** A step across an inward crease folds this much, at the seam's measure. */
const CREASE_FOLD = 2
/** How wide, in seam radii, the stretch a groove is weighed against is:
 *  wider than the spacing of the fine texture it should look past. */
const TEXTURE_CELLS = 6
/** How grooved the stretch round a groove is — the mean of its folds, as
 *  `texture` gives it — below which the groove counts whole, and above
 *  which not at all: a seam alone on smooth surface has a few hundredths
 *  round it, modelled fur a tenth and more. Between, it counts less as the
 *  stretch is more grooved. */
const TEXTURE_LOW = 0.04
const TEXTURE_HIGH = 0.1
/** How dear crossing from fur to smooth surface is, in radii of way for
 *  each seam's fold the grooving changes by: fur grooved a fifth over
 *  costs some 20 radii to leave, so a colour does not spill out of it, or
 *  into it, from a pair much further off than one inside. */
const TEXTURE_EDGE = 100
/** How much dearer a step is onto a triangle a picture shows in another
 *  colour, for each picture saying so: past the grooves inside fur, which
 *  cost a step little more than its length — so a colour keeps to where
 *  the picture shows it — but well short of a seam's whole cost, so the
 *  seam still says where, near the picture's edge, it changes. A smooth
 *  band through fur, a tie, has its edges' grooves taken for the fur's;
 *  this keeps its colour in it. */
const AGAINST_STEP = 8
/** How much cheaper a wall's step is along a groove, for each seam's fold:
 *  enough that a wall drawn between two dots finds the groove between
 *  them, not so much it wanders far off along another. */
const WALL_GROOVE = 10
/** How near, in seam radii, a ring's closing may come to the stretch drawn
 *  where it starts and ends — its ends' dots — though kept a radius off
 *  it everywhere else. */
const RING_END = 1.5

export class SeamField {
  readonly triangles: number
  /** How far apart neighbouring triangles' middles lie, on the mean. */
  readonly spacing: number
  private readonly neighbours: Int32Array
  /** Per edge slot (triangle × 3 + edge): an inward crease, which no part
   *  crosses. */
  private readonly crease: Uint8Array
  /** Each triangle's curvature, the most of its edges', before smoothing. */
  private readonly raw: Float32Array
  /** Each triangle's middle, x y z. */
  private readonly middles: Float32Array
  private readonly smoothed = new Map<number, Float32Array>()
  private readonly areas: Float32Array
  private textured: { radius: number; field: Float32Array } | null = null

  constructor(positions: Float32Array, indices: Uint32Array) {
    const n = Math.floor(indices.length / 3)
    this.triangles = n
    this.neighbours = edgeNeighbours(indices, positions.length / 3)
    const normals = faceNormals(positions, indices)
    const middles = (this.middles = new Float32Array(n * 3))
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) {
        middles[t * 3 + k] = (positions[indices[t * 3] * 3 + k] + positions[indices[t * 3 + 1] * 3 + k] + positions[indices[t * 3 + 2] * 3 + k]) / 3
      }
    }
    this.crease = new Uint8Array(n * 3)
    this.raw = new Float32Array(n)
    this.areas = new Float32Array(n)
    const creaseCos = Math.cos((CREASE_DEGREES * Math.PI) / 180)
    let gaps = 0
    let gapCount = 0
    for (let t = 0; t < n; t++) {
      const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
      this.areas[t] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
      let most = -Infinity
      for (let e = 0; e < 3; e++) {
        const u = this.neighbours[t * 3 + e]
        if (u < 0) continue
        const dx = middles[u * 3] - middles[t * 3]
        const dy = middles[u * 3 + 1] - middles[t * 3 + 1]
        const dz = middles[u * 3 + 2] - middles[t * 3 + 2]
        const gap = Math.hypot(dx, dy, dz)
        if (!(gap > 0)) continue
        gaps += gap
        gapCount++
        const cos = normals[t * 3] * normals[u * 3] + normals[t * 3 + 1] * normals[u * 3 + 1] + normals[t * 3 + 2] * normals[u * 3 + 2]
        // Inward where each normal leans towards the other triangle: the
        // two lean together across a valley, apart across a ridge.
        const lean = (normals[t * 3] - normals[u * 3]) * dx + (normals[t * 3 + 1] - normals[u * 3 + 1]) * dy + (normals[t * 3 + 2] - normals[u * 3 + 2]) * dz
        if (cos < creaseCos) {
          if (lean > 0) this.crease[t * 3 + e] = 1
          continue
        }
        const angle = Math.acos(Math.min(1, cos))
        most = Math.max(most, (lean > 0 ? angle : -angle) / gap)
      }
      this.raw[t] = most === -Infinity ? 0 : most
    }
    this.spacing = gapCount > 0 ? gaps / gapCount : 1
  }

  /** The rounds of smoothing a groove of this radius is sought over: about
   *  a quarter of the radius, as the spread of the averaging. */
  rounds(radius: number): number {
    const spread = radius / 4 / this.spacing
    return Math.max(0, Math.min(MAX_ROUNDS, Math.round(spread * spread * 1.33)))
  }

  /** Each triangle's curvature smoothed for grooves of this radius —
   *  positive where the surface folds inward, one over a length. */
  curvature(radius: number): Float32Array {
    const rounds = this.rounds(radius)
    let field = this.smoothed.get(rounds)
    if (field) return field
    let from = this.raw.slice()
    let to = new Float32Array(this.triangles)
    for (let r = 0; r < rounds; r++) {
      for (let t = 0; t < this.triangles; t++) {
        let sum = from[t]
        let count = 1
        for (let e = 0; e < 3; e++) {
          const u = this.neighbours[t * 3 + e]
          // Smoothing stops at a crease, as a part does.
          if (u < 0 || this.crease[t * 3 + e]) continue
          sum += from[u]
          count++
        }
        to[t] = sum / count
      }
      ;[from, to] = [to, from]
    }
    field = from
    // A few radii are kept, as the slider is dragged back and forth.
    if (this.smoothed.size >= 4) this.smoothed.delete(this.smoothed.keys().next().value!)
    this.smoothed.set(rounds, field)
    return field
  }

  /** The part triangle `seed` lies in, with grooves tighter than `radius`
   *  for seams between parts. */
  part(seed: number, radius: number): number[] {
    if (seed < 0 || seed >= this.triangles || !(radius > 0)) return []
    const k = this.curvature(radius)
    const limit = 1 / radius
    const nb = this.neighbours
    const open = (t: number, e: number) => nb[t * 3 + e] >= 0 && !this.crease[t * 3 + e]
    // A click in a groove: down to the part beside it, the way the surface
    // flattens fastest.
    let start = seed
    for (let guard = 0; k[start] >= limit && guard < this.triangles; guard++) {
      let next = -1
      for (let e = 0; e < 3; e++) {
        const u = nb[start * 3 + e]
        if (open(start, e) && k[u] < k[next < 0 ? start : next]) next = u
      }
      if (next < 0) break
      start = next
    }
    const taken = new Uint8Array(this.triangles)
    const out: number[] = [start]
    taken[start] = 1
    // The part up to its seams...
    for (let i = 0; i < out.length; i++) {
      const t = out[i]
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        if (!open(t, e) || taken[u] || k[u] >= limit) continue
        taken[u] = 1
        out.push(u)
      }
    }
    // ...and up the seam's side to the bottom of the groove.
    for (let i = 0; i < out.length; i++) {
      const t = out[i]
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        if (!open(t, e) || taken[u] || k[u] < limit || k[u] < k[t]) continue
        taken[u] = 1
        out.push(u)
      }
    }
    if (!taken[seed]) out.push(seed)
    return out
  }

  /** The pockets of a part: stretches of surface it closes round — the
   *  hollows between tufts of modelled fur, a dimple, a groove's end that
   *  a part did not climb — no bigger than `limit` triangles each. Each is
   *  what is reached from beside the part without crossing it; a stretch
   *  that reaches further is the rest of the model, not a pocket. */
  pockets(part: readonly number[], limit: number): number[][] {
    const inPart = new Uint8Array(this.triangles)
    for (const t of part) inPart[t] = 1
    const seen = new Uint8Array(this.triangles)
    const nb = this.neighbours
    const out: number[][] = []
    for (const t of part)
      for (let e = 0; e < 3; e++) {
        const start = nb[t * 3 + e]
        if (start < 0 || inPart[start] || seen[start]) continue
        // Flooded whole, even past the limit, so the rest of the model is
        // walked once rather than from every triangle along its edge.
        const region = [start]
        seen[start] = 1
        for (let i = 0; i < region.length; i++) {
          const s = region[i]
          for (let f = 0; f < 3; f++) {
            const u = nb[s * 3 + f]
            if (u < 0 || inPart[u] || seen[u]) continue
            seen[u] = 1
            region.push(u)
          }
        }
        if (region.length <= limit) out.push(region)
      }
    return out
  }

  /** A part split between seeds of different colours, which a part should
   *  not hold: a boundary is there that was too shallow to be a seam. Each
   *  seed's colour spreads across the part from it, nearest first, and a
   *  step into a triangle that folds inward costs as much more as it folds
   *  — SPLIT_GROOVE times over for one folding at the seam's own measure —
   *  so the colours meet along the deepest groove between them, however
   *  faint. Returns each triangle of `part`'s label, in its order. */
  split(part: readonly number[], seeds: readonly { tri: number; label: number }[], radius: number): Int32Array {
    const k = this.curvature(radius)
    const nb = this.neighbours
    const m = this.middles
    const at = new Map<number, number>()
    part.forEach((t, i) => at.set(t, i))
    const dist = new Float64Array(part.length).fill(Infinity)
    const label = new Int32Array(part.length)
    const queue = new Queue()
    for (const s of seeds) {
      const i = at.get(s.tri)
      if (i === undefined || dist[i] === 0) continue
      dist[i] = 0
      label[i] = s.label
      queue.push(0, i)
    }
    while (queue.size > 0) {
      const i = queue.pop()
      if (queue.top > dist[i]) continue
      const t = part[i]
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        const j = u < 0 ? undefined : at.get(u)
        if (j === undefined) continue
        const gap = Math.hypot(m[u * 3] - m[t * 3], m[u * 3 + 1] - m[t * 3 + 1], m[u * 3 + 2] - m[t * 3 + 2])
        const d = dist[i] + gap * (1 + SPLIT_GROOVE * Math.max(0, k[u] * radius))
        if (d >= dist[j]) continue
        dist[j] = d
        label[j] = label[i]
        queue.push(d, j)
      }
    }
    return label
  }

  /** Colours spread from the triangles given one (`labels` above 0) over
   *  the rest that `open` allows — every triangle with none given — as
   *  split spreads them within a part: nearest first, a step into a
   *  triangle folding inward dearer as it folds, and across an inward
   *  crease dearest, so the colours meet along the deep grooves and corners
   *  between them. Fills `labels` in place; a triangle no colour reaches
   *  keeps 0. `against`, if given, says how strongly the pictures showing
   *  a triangle hold a colour does not belong on it — 1 for one picture
   *  wholly against, less for one showing it partly there — each whole
   *  witness making a step into it AGAINST_STEP times dearer. `still`, 1
   *  for each triangle no colour steps into or sets out from: a wall drawn
   *  by hand — the part at a pair takes the wall's triangles next to it
   *  (paintSeedParts), and from there its colour would step straight out
   *  on the far side — and a part whose pair keeps to it. */
  grow(
    labels: Int32Array,
    radius: number,
    open: Uint8Array | null = null,
    against: ((t: number, label: number) => number) | null = null,
    still: Uint8Array | null = null,
  ): void {
    // Modelled fur, wrinkles and knuckle lines are grooves and creases
    // packed close, and a spread stopped by each runs along them in
    // stripes. A groove counts by how far it stands out from the grooves
    // round it: one alone — a seam, the edge of the fur against smooth
    // skin — fully, one among many like it hardly at all.
    const k = this.curvature(radius)
    const texture = this.texture(radius)
    const counts = (v: number) => Math.min(1, Math.max(0, (TEXTURE_HIGH - v) / (TEXTURE_HIGH - TEXTURE_LOW)))
    const nb = this.neighbours
    const m = this.middles
    const n = this.triangles
    const dist = new Float64Array(n).fill(Infinity)
    const queue = new Queue()
    for (let t = 0; t < n; t++)
      if (labels[t] > 0) {
        dist[t] = 0
        if (!still?.[t]) queue.push(0, t)
      }
    while (queue.size > 0) {
      const t = queue.pop()
      if (queue.top > dist[t]) continue
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        if (u < 0 || dist[u] === 0 || (open && open[u] !== 1) || still?.[u]) continue
        const gap = Math.hypot(m[u * 3] - m[t * 3], m[u * 3 + 1] - m[t * 3 + 1], m[u * 3 + 2] - m[t * 3 + 2])
        const fold = this.crease[t * 3 + e] ? CREASE_FOLD : Math.max(0, k[u] * radius)
        // And a wall where the surface changes its kind — fur giving way to
        // smooth skin — which the grooves of the fur, packed close, no longer
        // mark: as dear as TEXTURE_EDGE radii of way for each seam's fold
        // the grooving changes by.
        const d =
          dist[t] +
          gap * (1 + SPLIT_GROOVE * fold * counts(texture[u]) + (against ? AGAINST_STEP * against(u, labels[t]) : 0)) +
          TEXTURE_EDGE * radius * Math.abs(texture[u] - texture[t])
        if (d >= dist[u]) continue
        dist[u] = d
        labels[u] = labels[t]
        queue.push(d, u)
      }
    }
  }

  /** grow, for a painting at pairs: no colour across `walls`, and the
   *  colours of `kept` parts — pairs that keep to their part — held back
   *  till the rest have spread. What no other colour reached then — bare
   *  surface closed in by kept parts, a face between its hair and its eyes —
   *  takes the colours round it after all: a keep holds a colour back, it
   *  leaves no holes. */
  spreadKeeping(
    labels: Int32Array,
    radius: number,
    open: Uint8Array,
    against: ((t: number, label: number) => number) | null,
    walls: Uint8Array | null,
    kept: Uint8Array,
  ): void {
    const n = this.triangles
    const still = kept.slice()
    if (walls) for (let t = 0; t < n; t++) if (walls[t]) still[t] = 1
    this.grow(labels, radius, open, against, still)
    const left = new Uint8Array(n)
    let any = false
    for (let t = 0; t < n; t++)
      if (open[t] && labels[t] === 0 && !walls?.[t]) {
        left[t] = 1
        any = true
      }
    if (any) this.grow(labels, radius, left, against, walls)
  }

  /** How grooved the surface round each triangle is: the mean, by area,
   *  of each triangle's inward fold at the seam's measure — a crease
   *  CREASE_FOLD — over the space TEXTURE_CELLS radii across round it:
   *  cells of a grid, each taking the mean of itself and the 26 about it.
   *  A grid rather than rounds of smoothing over the mesh: the stretch is
   *  many triangles wide on a dense scan, and this costs the same however
   *  wide. */
  texture(radius: number): Float32Array {
    if (this.textured?.radius === radius) return this.textured.field
    const n = this.triangles
    const m = this.middles
    const k = this.curvature(radius)
    const cell = Math.max(this.spacing, (radius * TEXTURE_CELLS) / 3)
    const keyOf = (t: number) => [0, 1, 2].map((c) => Math.floor(m[t * 3 + c] / cell))
    const sums = new Map<string, [number, number]>()
    for (let t = 0; t < n; t++) {
      let fold = Math.max(0, k[t] * radius)
      for (let e = 0; e < 3; e++) if (this.crease[t * 3 + e]) fold = Math.max(fold, CREASE_FOLD)
      const id = keyOf(t).join(',')
      const s = sums.get(id)
      if (s) {
        s[0] += fold * this.areas[t]
        s[1] += this.areas[t]
      } else sums.set(id, [fold * this.areas[t], this.areas[t]])
    }
    // Each cell's mean with the 26 about it; null for a cell with no
    // surface near it.
    const blurred = new Map<string, number | null>()
    const cellMean = (x: number, y: number, z: number): number | null => {
      const id = `${x},${y},${z}`
      let got = blurred.get(id)
      if (got !== undefined) return got
      let fold = 0, area = 0
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const s = sums.get(`${x + dx},${y + dy},${z + dz}`)
            if (s) {
              fold += s[0]
              area += s[1]
            }
          }
      got = area > 0 ? fold / area : null
      blurred.set(id, got)
      return got
    }
    // Between the cells' middles, blended by nearness, so the field changes
    // smoothly across the surface rather than in steps at the cells'
    // walls: where fur gives way to skin, a spread meets the change along
    // the surface's own line, not the grid's.
    const field = new Float32Array(n)
    for (let t = 0; t < n; t++) {
      const f = [0, 1, 2].map((c) => m[t * 3 + c] / cell - 0.5)
      const base = f.map(Math.floor)
      const w = f.map((v, c) => v - base[c])
      let sum = 0, weight = 0
      for (let corner = 0; corner < 8; corner++) {
        const pick = [corner & 1, (corner >> 1) & 1, (corner >> 2) & 1]
        const v = cellMean(base[0] + pick[0], base[1] + pick[1], base[2] + pick[2])
        if (v === null) continue
        const wt = pick.reduce((p, b, c) => p * (b ? w[c] : 1 - w[c]), 1)
        sum += v * wt
        weight += wt
      }
      field[t] = weight > 0 ? sum / weight : 0
    }
    this.textured = { radius, field }
    return field
  }

  /** How far each triangle folds inward, at the seam's measure: 1 for a
   *  groove of this radius, CREASE_FOLD at an inward crease, 0 where it is
   *  flat or bulges out. */
  folds(radius: number): Float32Array {
    const k = this.curvature(radius)
    const out = new Float32Array(this.triangles)
    for (let t = 0; t < this.triangles; t++) {
      const creased = this.crease[t * 3] || this.crease[t * 3 + 1] || this.crease[t * 3 + 2]
      out[t] = creased ? CREASE_FOLD : Math.max(0, k[t] * radius)
    }
    return out
  }

  /** A wall through the triangles `through`, in order: from each to the
   *  next along the way that keeps most to the grooves — a step there as
   *  much cheaper as it folds, so a few dots are enough and the wall runs
   *  where the colours on a model meet — and one triangle more on either
   *  side, so no step round a corner of it gets through. With `ring`, it
   *  is closed from its last dot back to its first the other way round —
   *  round the back of a wrist whose front the dots lie along — kept off
   *  the stretch already drawn. The triangles, each once. */
  wall(through: readonly number[], radius: number, ring = false): number[] {
    const fold = this.folds(radius)
    const nb = this.neighbours
    const m = this.middles
    const n = this.triangles
    const on = new Uint8Array(n)
    const path: number[] = []
    const join = (from: number, to: number, blocked: Uint8Array | null) => {
      const dist = new Float64Array(n).fill(Infinity)
      const back = new Int32Array(n).fill(-1)
      const queue = new Queue()
      dist[from] = 0
      queue.push(0, from)
      while (queue.size > 0) {
        const t = queue.pop()
        if (queue.top > dist[t]) continue
        if (t === to) break
        for (let e = 0; e < 3; e++) {
          const u = nb[t * 3 + e]
          if (u < 0 || (blocked && blocked[u] && u !== to)) continue
          const gap = Math.hypot(m[u * 3] - m[t * 3], m[u * 3 + 1] - m[t * 3 + 1], m[u * 3 + 2] - m[t * 3 + 2])
          const d = dist[t] + gap / (1 + WALL_GROOVE * fold[u])
          if (d >= dist[u]) continue
          dist[u] = d
          back[u] = t
          queue.push(d, u)
        }
      }
      if (!Number.isFinite(dist[to])) return
      for (let t = to; t >= 0; t = t === from ? -1 : back[t])
        if (!on[t]) {
          on[t] = 1
          path.push(t)
        }
    }
    for (let i = 0; i + 1 < through.length; i++) join(through[i], through[i + 1], null)
    if (ring && through.length >= 2 && path.length > 0) {
      // Not alongside what is drawn — within a radius of it — but for near
      // its ends, where the closing has to start and finish.
      const fromDrawn = this.reach(path, radius)
      const fromEnds = this.reach([through[0], through[through.length - 1]], RING_END * radius)
      const blocked = new Uint8Array(n)
      for (let t = 0; t < n; t++) blocked[t] = fromDrawn[t] <= radius && fromEnds[t] > RING_END * radius ? 1 : 0
      join(through[through.length - 1], through[0], blocked)
    }
    const out = path.slice()
    for (const t of path)
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        if (u >= 0 && !on[u]) {
          on[u] = 1
          out.push(u)
        }
      }
    return out
  }

  /** How far each triangle lies from the nearest of `from`, along the
   *  surface, up to `limit`; Infinity further. */
  private reach(from: readonly number[], limit: number): Float64Array {
    const nb = this.neighbours
    const m = this.middles
    const dist = new Float64Array(this.triangles).fill(Infinity)
    const queue = new Queue()
    for (const t of from) {
      dist[t] = 0
      queue.push(0, t)
    }
    while (queue.size > 0) {
      const t = queue.pop()
      if (queue.top > dist[t]) continue
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        if (u < 0) continue
        const d = dist[t] + Math.hypot(m[u * 3] - m[t * 3], m[u * 3 + 1] - m[t * 3 + 1], m[u * 3 + 2] - m[t * 3 + 2])
        if (d > limit || d >= dist[u]) continue
        dist[u] = d
        queue.push(d, u)
      }
    }
    return dist
  }

  /** Give each triangle of `mask` with no label (0) the label of the
   *  labelled surface nearest it across the mask, step by step — a wall's
   *  own triangles taking the colours either side of it, meeting in its
   *  middle. In place. */
  fillIn(labels: Int32Array, mask: Uint8Array): void {
    const nb = this.neighbours
    let front: number[] = []
    for (let t = 0; t < this.triangles; t++) {
      if (!mask[t] || labels[t] !== 0) continue
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e]
        if (u >= 0 && labels[u] !== 0) {
          front.push(t)
          break
        }
      }
    }
    while (front.length > 0) {
      const give: [number, number][] = []
      for (const t of front) {
        if (labels[t] !== 0) continue
        for (let e = 0; e < 3; e++) {
          const u = nb[t * 3 + e]
          if (u >= 0 && labels[u] !== 0) {
            give.push([t, labels[u]])
            break
          }
        }
      }
      const next: number[] = []
      for (const [t, l] of give) {
        if (labels[t] !== 0) continue
        labels[t] = l
        for (let e = 0; e < 3; e++) {
          const u = nb[t * 3 + e]
          if (u >= 0 && mask[u] && labels[u] === 0) next.push(u)
        }
      }
      front = next
    }
  }

  /** Every triangle's part, numbered from 0, with grooves tighter than
   *  `radius` for seams between parts: the parts a click would take, each
   *  grown from a triangle off the seams. A seam's triangles left over —
   *  the far side of a groove no part climbed — go to the part beside them,
   *  so the boundary still lies in the groove. Returns the part of each
   *  triangle and how many parts there are. */
  parts(radius: number): { of: Int32Array; count: number } {
    const of = new Int32Array(this.triangles).fill(-1)
    if (!(radius > 0)) return { of: of.fill(0), count: this.triangles > 0 ? 1 : 0 }
    const k = this.curvature(radius)
    const limit = 1 / radius
    let count = 0
    for (let seed = 0; seed < this.triangles; seed++) {
      if (of[seed] >= 0 || k[seed] >= limit) continue
      for (const t of this.part(seed, radius)) if (of[t] < 0) of[t] = count
      count++
    }
    // What is left, from the parts outward across the surface, creases
    // too: a seam's triangle joins the nearest part.
    const nb = this.neighbours
    let front: number[] = []
    for (let t = 0; t < this.triangles; t++) if (of[t] >= 0) front.push(t)
    while (front.length > 0) {
      const next: number[] = []
      for (const t of front)
        for (let e = 0; e < 3; e++) {
          const u = nb[t * 3 + e]
          if (u < 0 || of[u] >= 0) continue
          of[u] = of[t]
          next.push(u)
        }
      front = next
    }
    // A piece no part reaches — a loose shell all groove — is a part of
    // its own.
    for (let t = 0; t < this.triangles; t++) {
      if (of[t] >= 0) continue
      const stack = [t]
      of[t] = count
      while (stack.length > 0) {
        const s = stack.pop()!
        for (let e = 0; e < 3; e++) {
          const u = nb[s * 3 + e]
          if (u >= 0 && of[u] < 0) {
            of[u] = count
            stack.push(u)
          }
        }
      }
      count++
    }
    return { of, count }
  }

  /** The parts with their pockets folded in: a part that touches only one
   *  other, and is no more than `share` of its size, becomes part of it —
   *  the smallest first, so a pocket within a pocket goes too. Numbered
   *  again from 0. */
  collapsePockets(parts: { of: Int32Array; count: number }, share: number): { of: Int32Array; count: number } {
    const of = parts.of.slice()
    const size = new Float64Array(parts.count)
    for (let t = 0; t < this.triangles; t++) size[of[t]]++
    const into = Int32Array.from({ length: parts.count }, (_, i) => i)
    const find = (p: number): number => {
      while (into[p] !== p) p = into[p] = into[into[p]]
      return p
    }
    const nb = this.neighbours
    const byPart: number[][] = Array.from({ length: parts.count }, () => [])
    for (let t = 0; t < this.triangles; t++) byPart[of[t]].push(t)
    const order = Array.from({ length: parts.count }, (_, i) => i).sort((a, b) => size[a] - size[b])
    for (const p of order) {
      const own = find(p)
      let only = -1
      let touches = 0
      for (const t of byPart[p]) {
        for (let e = 0; e < 3; e++) {
          const u = nb[t * 3 + e]
          if (u < 0) continue
          const q = find(of[u])
          if (q === own || q === only) continue
          only = q
          touches++
          if (touches > 1) break
        }
        if (touches > 1) break
      }
      if (touches !== 1 || size[own] > share * size[only]) continue
      into[own] = only
      size[only] += size[own]
    }
    const renumber = new Int32Array(parts.count).fill(-1)
    let count = 0
    for (let t = 0; t < this.triangles; t++) {
      const r = find(of[t])
      if (renumber[r] < 0) renumber[r] = count++
      of[t] = renumber[r]
    }
    return { of, count }
  }
}
