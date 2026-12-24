// SPDX-License-Identifier: AGPL-3.0-only
// A picture laid onto a model by its parts rather than by its pixels: each
// part of the model — told apart by the seams between them (core/seams.ts)
// — takes the colour that covers most of it where the picture falls on it,
// whole, up to its seams.
//
// Laid pixel by pixel, a picture of a figure only roughly in the model's
// pose spills: the arm's colour over the edge of the chest, the face's onto
// the fur. Asking each part only which colour it wears, the seams draw the
// boundaries and the picture need only be near enough to vote, so it no
// longer has to match. A part wears its colour all round, its back and
// what the view does not see as well.
//
// A part that wears a pattern — a striped shirt, a face with a lighter
// muzzle — would be lost brought down to one colour. One whose second
// colour covers at least `patternShare` of it is left to be laid pixel by
// pixel instead, the pattern kept, only within that part. Only a part of
// some size, though: a clump of modelled fur under a highlight is not a
// pattern, only light.
//
// Modelled fur, hair or folds cut a surface into many small parts, each
// with a groove round it, and each voting alone takes whatever shade of
// the picture lies over it: the fur comes out streaked, highlight and
// shadow clump by clump. So the parts then agree with their neighbours —
// each weighs what it saw against the colours of the parts round it, by
// the length of the border it shares with each, settling round by round
// (iterated conditional modes over the parts). A clump that saw mostly its
// surroundings' colour, or saw little, follows them; one clearly of
// another colour — an eye, a button — keeps it. A part the picture missed,
// the figure's pose a little off there, takes the colour round it when
// coloured parts close most of its border.

import { KEEP, pictureReader, type Projection } from './pictureMapping'
import { edgeNeighbours, type TrianglePaint } from '../../../src/paint/trianglePaint'
import type { Hex } from '../../../src/paint/palette'

/** A part must be seen over at least this share of all the view sees of
 *  the model to wear a pattern. */
const PATTERN_MIN = 0.02
/** The most rounds the parts take to agree — enough for a colour to spread
 *  round the back of a figure, clump by clump, a round being cheap. */
const AGREE_ROUNDS = 100
/** A part with no colour of its own takes its neighbours' when coloured
 *  parts close at least this share of its border. */
const ENCLOSED = 0.5

/** A part the picture covers less of than this, of what the view sees of
 *  it, is left as it was: the picture hardly reaches it. */
const MIN_COVER = 0.3

/** Where in a triangle the picture is read: its middle and three places
 *  between the middle and its corners, as barycentric weights. */
const SAMPLES: [number, number, number][] = [
  [1 / 3, 1 / 3, 1 / 3],
  [2 / 3, 1 / 6, 1 / 6],
  [1 / 6, 2 / 3, 1 / 6],
  [1 / 6, 1 / 6, 2 / 3],
]

export interface PartVote {
  /** The colour the part takes whole, a palette label; 0 when it is left
   *  — the picture hardly reaches it — or wears a pattern. */
  label: number
  /** It wears a pattern: laid pixel by pixel. */
  pattern: boolean
  /** The share of it the most common colour covers, and the next. */
  first: number
  second: number
}

/** How each part votes, by the area of it the view sees in each colour,
 *  each place weighed by how squarely it faces the view — a slope seen
 *  slantwise tells less. `parts` gives each triangle's part; `only`, when
 *  given, the triangles that count. `agree`, 0 to 1, is how much a part
 *  goes by its neighbours: 0 not at all, each part alone; at 1 a part all
 *  of one colour, ringed by another, takes the ring's. */
export function voteParts(
  paint: TrianglePaint,
  p: Projection,
  parts: { of: Int32Array; count: number },
  patternShare: number,
  only: Uint8Array | null = null,
  agree = 0,
): PartVote[] {
  const pos = paint.vertexPositions()
  const idx = paint.indices
  const { labelAtXYZ, facingOf, slopeOf } = pictureReader(paint, p)
  const labels = Math.max(1, ...p.labels) + 1
  const votes = new Float64Array(parts.count * labels)
  const seen = new Float64Array(parts.count)
  for (let t = 0; t < paint.triangles; t++) {
    if (only && only[t] !== 1) continue
    const f = facingOf(t)
    if (Number.isNaN(f)) continue
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    const w = (area * Math.abs(f)) / SAMPLES.length
    if (!(w > 0)) continue
    const part = parts.of[t]
    const slope = slopeOf(f)
    for (const [wa, wb, wc] of SAMPLES) {
      const l = labelAtXYZ(
        wa * pos[a] + wb * pos[b] + wc * pos[c],
        wa * pos[a + 1] + wb * pos[b + 1] + wc * pos[c + 1],
        wa * pos[a + 2] + wb * pos[b + 2] + wc * pos[c + 2],
        slope,
      )
      // Hidden behind another part: not seen, so no vote either way.
      if (l === KEEP && p.depth && !seenHere(p, pos, a, b, c, wa, wb, wc, slope)) continue
      seen[part] += w
      if (l !== KEEP) votes[part * labels + l] += w
    }
  }
  let seenAll = 0
  for (let part = 0; part < parts.count; part++) seenAll += seen[part]
  const out: PartVote[] = []
  const totals = new Float64Array(parts.count)
  for (let part = 0; part < parts.count; part++) {
    let total = 0, best = 0, bestW = 0, nextW = 0
    for (let l = 1; l < labels; l++) {
      const v = votes[part * labels + l]
      total += v
      if (v > bestW) {
        nextW = bestW
        bestW = v
        best = l
      } else if (v > nextW) nextW = v
    }
    if (total === 0 || total < MIN_COVER * seen[part]) {
      out.push({ label: 0, pattern: false, first: 0, second: 0 })
      continue
    }
    totals[part] = total
    const first = bestW / total, second = nextW / total
    const pattern = second >= patternShare && seen[part] >= PATTERN_MIN * seenAll
    out.push({ label: pattern ? 0 : best, pattern, first, second })
  }
  if (agree > 0) agreeWithNeighbours(paint, parts, votes, labels, totals, seen, out, agree, only)
  return out
}

/** Settle each part's colour against its neighbours' — see the top of the
 *  file. A part's cost for a colour is the share of what it saw in other
 *  colours, scaled by how much of it the picture covered, plus `agree`
 *  times the share of its border with parts of another colour. */
function agreeWithNeighbours(
  paint: TrianglePaint,
  parts: { of: Int32Array; count: number },
  votes: Float64Array,
  labels: number,
  totals: Float64Array,
  seen: Float64Array,
  out: PartVote[],
  agree: number,
  only: Uint8Array | null,
): void {
  const pos = paint.vertexPositions()
  const idx = paint.indices
  const nb = edgeNeighbours(idx, pos.length / 3)
  const of = parts.of
  // The border each pair of parts shares, by the length of its edges.
  const borders = new Map<number, number>()
  const border = new Float64Array(parts.count)
  for (let t = 0; t < paint.triangles; t++) {
    if (only && only[t] !== 1) continue
    for (let e = 0; e < 3; e++) {
      const u = nb[t * 3 + e]
      if (u <= t || of[u] === of[t] || (only && only[u] !== 1)) continue
      const a = idx[t * 3 + e] * 3, b = idx[t * 3 + ((e + 1) % 3)] * 3
      const len = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2])
      const p = Math.min(of[t], of[u]), q = Math.max(of[t], of[u])
      const key = p * parts.count + q
      borders.set(key, (borders.get(key) ?? 0) + len)
      border[p] += len
      border[q] += len
    }
  }
  const start = new Int32Array(parts.count + 1)
  for (const key of borders.keys()) {
    start[Math.floor(key / parts.count) + 1]++
    start[(key % parts.count) + 1]++
  }
  for (let i = 0; i < parts.count; i++) start[i + 1] += start[i]
  const fill = start.slice(0, parts.count)
  const other = new Int32Array(start[parts.count])
  const length = new Float64Array(start[parts.count])
  for (const [key, len] of borders) {
    const p = Math.floor(key / parts.count), q = key % parts.count
    other[fill[p]] = q
    length[fill[p]++] = len
    other[fill[q]] = p
    length[fill[q]++] = len
  }

  // The colour each part shows its neighbours: a patterned one its most
  // common colour, held still.
  const label = new Int32Array(parts.count)
  for (let part = 0; part < parts.count; part++) {
    const v = out[part]
    if (v.pattern) {
      let best = 0
      for (let l = 1; l < labels; l++) if (votes[part * labels + l] > votes[part * labels + best]) best = l
      label[part] = best
    } else label[part] = v.label
  }
  const round = new Float64Array(labels)
  for (let r = 0; r < AGREE_ROUNDS; r++) {
    let moved = 0
    for (let part = 0; part < parts.count; part++) {
      if (out[part].pattern || border[part] === 0) continue
      round.fill(0)
      let coloured = 0
      for (let i = start[part]; i < start[part + 1]; i++) {
        const l = label[other[i]]
        if (l > 0) {
          round[l] += length[i]
          coloured += length[i]
        }
      }
      let next = label[part]
      const total = totals[part]
      if (total === 0) {
        // Nothing of its own: the colour round it, if it is closed in.
        if (coloured >= ENCLOSED * border[part]) {
          next = 0
          for (let l = 1; l < labels; l++) if (round[l] > round[next]) next = l
        } else next = 0
      } else {
        const cover = Math.min(1, total / Math.max(seen[part], 1e-300))
        let cost = Infinity
        for (let l = 1; l < labels; l++) {
          if (votes[part * labels + l] === 0 && round[l] === 0) continue
          const c = cover * (1 - votes[part * labels + l] / total) + (agree * (border[part] - round[l])) / border[part]
          if (c < cost - 1e-12) {
            cost = c
            next = l
          }
        }
      }
      if (next !== label[part]) {
        label[part] = next
        moved++
      }
    }
    if (moved === 0) break
  }
  for (let part = 0; part < parts.count; part++) if (!out[part].pattern) out[part].label = label[part]
}

/** Whether the place is the nearest surface the view sees there — told
 *  apart from one the picture misses, which still counts as seen. */
function seenHere(p: Projection, pos: Float32Array, a: number, b: number, c: number, wa: number, wb: number, wc: number, slope: number): boolean {
  const x = wa * pos[a] + wb * pos[b] + wc * pos[c]
  const y = wa * pos[a + 1] + wb * pos[b + 1] + wc * pos[c + 1]
  const z = wa * pos[a + 2] + wb * pos[b + 2] + wc * pos[c + 2]
  const [mx, my] = p.view.at([x, y, z])
  return p.depth!.seenAt(mx, my, p.view.depth([x, y, z]), slope)
}

/** Paint each part whole that votes for one colour, and give back a mask of
 *  the triangles of the parts that wear a pattern, to be laid pixel by
 *  pixel. `only`, when given, keeps both to those triangles. Returns the
 *  triangles whose colour changed, and how many parts went each way. */
export function paintParts(
  paint: TrianglePaint,
  parts: { of: Int32Array; count: number },
  votes: readonly PartVote[],
  only: Uint8Array | null = null,
): { changed: number[]; pattern: Uint8Array; whole: number; patterned: number } {
  const byLabel = new Map<number, number[]>()
  const pattern = new Uint8Array(paint.triangles)
  for (let t = 0; t < paint.triangles; t++) {
    if (only && only[t] !== 1) continue
    const v = votes[parts.of[t]]
    if (v.pattern) pattern[t] = 1
    else if (v.label > 0) {
      let list = byLabel.get(v.label)
      if (!list) byLabel.set(v.label, (list = []))
      list.push(t)
    }
  }
  const changed: number[] = []
  // One by one: a whole part can be more triangles than a call takes
  // arguments.
  for (const [label, tris] of byLabel) for (const t of paint.setTriangles(tris, label)) changed.push(t)
  return {
    changed,
    pattern,
    whole: votes.filter((v) => v.label > 0).length,
    patterned: votes.filter((v) => v.pattern).length,
  }
}

// ---------------------------------------------------------------------------
// The parts at the pairs. Where the picture's pose is too far from the
// model's for any laying to hold, the pairs still say what matters: this
// spot of the picture is that spot of the model. Each pair's spot on the
// model takes the part there — as a click of the Part tool would — painted
// in the colour, of those the picture is read in, most of the picture
// round the pair's spot on it is nearest. No view, no fit, nothing laid
// between the pairs.

/** The palette's colour, as a label from 1, most of the pixels round
 *  (u, v) — shares of the picture's width and height — are nearest; each
 *  pixel takes its nearest, so a spot near an edge goes by the side most
 *  of it lies on. 0 when the picture is see-through all round there. */
export function paletteLabelAt(
  rgba: ArrayLike<number>,
  cols: number,
  rows: number,
  u: number,
  v: number,
  palette: readonly (readonly [number, number, number])[],
  reach = Math.max(2, Math.round(0.006 * Math.max(cols, rows))),
): number {
  const ci = Math.min(cols - 1, Math.max(0, Math.floor(u * cols)))
  const cj = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)))
  const counts = new Float64Array(palette.length + 1)
  for (let j = Math.max(0, cj - reach); j <= Math.min(rows - 1, cj + reach); j++)
    for (let i = Math.max(0, ci - reach); i <= Math.min(cols - 1, ci + reach); i++) {
      const o = (j * cols + i) * 4
      if (rgba[o + 3] < 128) continue
      let best = 0, bestD = Infinity
      palette.forEach(([r, g, b], k) => {
        // Weighed as the eye weighs them, as mergeColours does.
        const d = 2 * (rgba[o] - r) ** 2 + 4 * (rgba[o + 1] - g) ** 2 + 3 * (rgba[o + 2] - b) ** 2
        if (d < bestD) [bestD, best] = [d, k + 1]
      })
      // The pixels nearer the spot count more.
      counts[best] += 1 / (1 + Math.hypot(i - ci, j - cj))
    }
  let label = 0
  for (let k = 1; k < counts.length; k++) if (counts[k] > counts[label]) label = k
  return label
}

/** The mean colour of the picture's opaque pixels round (u, v), as far as
 *  paletteLabelAt looks; black where all round is see-through. */
export function meanColourAt(
  rgba: ArrayLike<number>,
  cols: number,
  rows: number,
  u: number,
  v: number,
  reach = Math.max(2, Math.round(0.006 * Math.max(cols, rows))),
): Hex {
  const ci = Math.min(cols - 1, Math.max(0, Math.floor(u * cols)))
  const cj = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)))
  let r = 0, g = 0, b = 0, n = 0
  for (let j = Math.max(0, cj - reach); j <= Math.min(rows - 1, cj + reach); j++)
    for (let i = Math.max(0, ci - reach); i <= Math.min(cols - 1, ci + reach); i++) {
      const o = (j * cols + i) * 4
      if (rgba[o + 3] < 128) continue
      r += rgba[o]
      g += rgba[o + 1]
      b += rgba[o + 2]
      n++
    }
  const hex = (x: number) => Math.round(n > 0 ? x / n : 0).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** The triangle whose middle lies nearest `at`. */
export function nearestTriangle(paint: TrianglePaint, at: readonly [number, number, number]): number {
  const pos = paint.vertexPositions()
  const idx = paint.indices
  let best = -1, bestD = Infinity
  for (let t = 0; t < paint.triangles; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
    const d =
      ((pos[a] + pos[b] + pos[c]) / 3 - at[0]) ** 2 + ((pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3 - at[1]) ** 2 + ((pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - at[2]) ** 2
    if (d < bestD) [bestD, best] = [d, t]
  }
  return best
}

/** The part a seed at triangle `seed` paints, as paintSeedParts takes it:
 *  the Part tool's part, its pockets up to `pocketShare` folded in, and with
 *  `walls` only the side of them the seed is on — into a wall, and along it,
 *  but not out of it again. `neighbours` the mesh's edge neighbours, needed
 *  with walls. */
export function seedPart(
  field: { part(seed: number, radius: number): number[]; pockets(part: readonly number[], limit: number): number[][] },
  seed: number,
  radius: number,
  pocketShare: number | null,
  walls: Uint8Array | null,
  neighbours: Int32Array | null,
): number[] {
  const whole = field.part(seed, radius)
  if (pocketShare !== null) for (const pocket of field.pockets(whole, Math.max(1, Math.floor(pocketShare * whole.length)))) for (const t of pocket) whole.push(t)
  if (!walls || !neighbours) return whole
  const inPart = new Set(whole)
  const seen = new Set([seed])
  const stack = [seed]
  while (stack.length > 0) {
    const t = stack.pop()!
    for (let e = 0; e < 3; e++) {
      const u = neighbours[t * 3 + e]
      if (u < 0 || seen.has(u) || !inPart.has(u) || (walls[t] && !walls[u] && t !== seed)) continue
      seen.add(u)
      stack.push(u)
    }
  }
  return whole.filter((t) => seen.has(t))
}

/** Paint the part each seed triangle lies in with its label, as the Part
 *  tool takes it: grooves tighter than `radius` for seams, and with
 *  `pocketShare` the pockets up to that share of the part folded in. A
 *  part holding seeds of different colours has a boundary in it the seams
 *  missed: it is split between them along its deepest groove
 *  (SeamField.split). `walls`, 1 for each triangle of a wall drawn by
 *  hand, cuts a part too: a seed takes only the side of it its own lies
 *  on, and the wall's triangles next to it. Returns the triangles changed,
 *  how many parts were split, the label each triangle was given — 0 where
 *  none — and, 1 for each, the triangles given by seeds that `keep` to
 *  their part: a tie's red, an eye's white, not to spread further. Where a
 *  colour comes from seeds that keep and seeds that do not, it spreads. */
export function paintSeedParts(
  paint: TrianglePaint,
  field: {
    part(seed: number, radius: number): number[]
    pockets(part: readonly number[], limit: number): number[][]
    split(part: readonly number[], seeds: readonly { tri: number; label: number }[], radius: number): Int32Array
  },
  seeds: readonly { tri: number; label: number; keep?: boolean }[],
  radius: number,
  pocketShare: number | null,
  walls: Uint8Array | null = null,
): { changed: number[]; split: number; given: Int32Array; kept: Uint8Array } {
  const nb = walls ? edgeNeighbours(paint.indices, paint.vertexPositions().length / 3) : null
  // The seeds by the part they lie in, each part found once.
  const groupOf = new Map<number, number>()
  const groups: { tris: number[]; seeds: { tri: number; label: number; keep?: boolean }[] }[] = []
  for (const seed of seeds) {
    const g = groupOf.get(seed.tri)
    if (g !== undefined) {
      groups[g].seeds.push(seed)
      continue
    }
    const tris = seedPart(field, seed.tri, radius, pocketShare, walls, nb)
    for (const t of tris) if (!groupOf.has(t)) groupOf.set(t, groups.length)
    groups.push({ tris, seeds: [seed] })
  }
  const changed = new Set<number>()
  const given = new Int32Array(paint.triangles)
  const kept = new Uint8Array(paint.triangles)
  let split = 0
  for (const { tris, seeds: own } of groups) {
    const labels = new Set(own.map((s) => s.label))
    // A label keeps to its part only if every seed of it here asks to.
    const keeps = (label: number) => own.every((s) => s.label !== label || s.keep === true)
    if (labels.size === 1) {
      const keep = keeps(own[0].label) ? 1 : 0
      for (const t of tris) {
        given[t] = own[0].label
        kept[t] = keep
      }
      for (const t of paint.setTriangles(tris, own[0].label)) changed.add(t)
      continue
    }
    split++
    const of = field.split(tris, own, radius)
    const byLabel = new Map<number, number[]>()
    tris.forEach((t, i) => {
      if (of[i] === 0) return
      given[t] = of[i]
      kept[t] = keeps(of[i]) ? 1 : 0
      let list = byLabel.get(of[i])
      if (!list) byLabel.set(of[i], (list = []))
      list.push(t)
    })
    for (const [label, list] of byLabel) for (const t of paint.setTriangles(list, label)) changed.add(t)
  }
  return { changed: [...changed], split, given, kept }
}

/** Which seed painted each triangle a run of the seeds painted — its index
 *  in `seeds`, or -1 where the run painted nothing. `painted` is the label
 *  the run left on each triangle, 0 where none; `given`, the label its
 *  seed's part gave it, as paintSeedParts returns it. Traced back after the
 *  fact rather than carried through the spread, which moves labels and not
 *  where they came from: out from each seed through its own colour, first
 *  across the parts the seeds gave, so a part is told by the seed in it and
 *  not by one whose spread reached it round the back, then across what
 *  spread from them. Hops, not lengths: the seed nearest along the colour
 *  is near enough to say which to look at. */
export function seedsOf(
  neighbours: Int32Array,
  seeds: readonly { tri: number; label: number }[],
  painted: Int32Array,
  given: Int32Array,
): Int32Array {
  const from = new Int32Array(painted.length).fill(-1)
  let queue: number[] = []
  seeds.forEach((s, i) => {
    if (s.tri < 0 || s.tri >= painted.length || painted[s.tri] !== s.label || from[s.tri] >= 0) return
    from[s.tri] = i
    queue.push(s.tri)
  })
  const reached: number[] = []
  for (const onlyGiven of [true, false]) {
    if (!onlyGiven) queue = reached.slice()
    for (let head = 0; head < queue.length; head++) {
      const t = queue[head]
      if (onlyGiven) reached.push(t)
      const label = painted[t]
      for (let e = 0; e < 3; e++) {
        const u = neighbours[t * 3 + e]
        if (u < 0 || from[u] >= 0 || painted[u] !== label || (onlyGiven && given[u] !== label)) continue
        from[u] = from[t]
        queue.push(u)
      }
    }
  }
  return from
}
