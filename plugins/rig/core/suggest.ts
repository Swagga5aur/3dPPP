// SPDX-License-Identifier: AGPL-3.0-only
// A skeleton suggested from the model's shape alone: where its limbs end, a
// line down the middle of each back to the body, and joints along it.
//
// The limbs are found the way TEASAR finds the branches of a nerve cell —
// Sato, Bitter, Bender, Kaufman and Nakajima, "TEASAR: tree-structure
// extraction algorithm for accurate and robust skeletons", 2000. The place
// furthest from the body's middle, going through the body, is the end of a
// limb; the cheapest way back, where it is cheap to be deep inside, is the
// limb's middle line; everything about as near that line as the limb is thick
// is then part of it, and the furthest place left is the end of the next.

import { Queue } from '../../../src/paint/spread'
import type { Vec3 } from '../../../src/core/types'
import { AIR, fillBody, waysOf, type Body } from './body'
import { depthOf, SHAPE_CELLS, wingsOf, type WingKind } from './wings'
import { across, sidesOf } from './mirror'

/** The most limbs suggested. */
export const MOST_LIMBS = 12
/** A limb stands out of what it leaves by at least this share of the model's
 *  size to be one at all. */
const STANDS_OUT = 0.03
/** Without a number asked for: those that count for this much — how far they
 *  stand out, a thin one for less than a thick one. */
const COUNTS = 0.06
const USUAL_LIMBS = 10
/** A line comes to one within this share of how deep that is. */
const JOINS = 0.7
/** A limb takes in what is this many times its thickness from its line. */
const TAKES_IN = 1.6

export interface Suggestion {
  /** The joints, the one a joint hangs from always before it. */
  joints: { parent: number | null; at: Vec3 }[]
  limbs: number
}

/** A skeleton with `wanted` limbs, or, with null, as many as stand out.
 *  `lines` is how many of them are looked for by their ends: one fewer where
 *  a head larger than the body is a limb as well. `kinds` says what each part
 *  wings.ts offers is. */
export function suggestSkeleton(positions: Float32Array, indices: Uint32Array, wanted: number | null = null, cells = SHAPE_CELLS, lines = wanted, kinds: readonly WingKind[] = []): Suggestion {
  if (indices.length === 0) return { joints: [], limbs: 0 }
  const body = fillBody(positions, indices, cells)
  const { lo, h, nx, ny, nz, kind } = body
  const nxy = nx * ny
  const ways = waysOf(body)
  const place = (c: number): Vec3 => [lo[0] + ((c % nx) + 0.5) * h, lo[1] + (Math.floor((c % nxy) / nx) + 0.5) * h, lo[2] + (Math.floor(c / nxy) + 0.5) * h]

  const deep = depthOf(body)
  // The parts that are wings, by their roots, and the cells no other limb is
  // to end in.
  const parts = kinds.some((k) => k !== 'limbs') ? wingsOf(body, deep) : []
  const wings = new Map(parts.filter((_, i) => kinds[i] === 'wing').map((p) => [p.root, p]))
  const barred = new Uint8Array(kind.length)
  parts.forEach((p, i) => {
    if (kinds[i] === 'wing' || kinds[i] === 'none') for (const c of p.cells) barred[c] = 1
  })
  let middle = -1
  for (let c = 0; c < kind.length; c++) if (kind[c] !== AIR && (middle < 0 || deep[c] > deep[middle])) middle = c
  if (middle < 0) return { joints: [], limbs: 0 }
  const deepest = deep[middle]

  /** Outward from `from` through the body, `cost` for a step into a cell. */
  const spread = (from: Iterable<number>, cost: (to: number, long: number) => number, back: Int32Array | null): Float32Array => {
    const far = new Float32Array(kind.length).fill(Infinity)
    const queue = new Queue()
    for (const c of from) {
      far[c] = 0
      queue.push(0, c)
    }
    while (queue.size > 0) {
      const c = queue.pop(), d = queue.top
      if (d > far[c]) continue
      for (const w of ways) {
        const u = c + w.on
        if (kind[u] === AIR) continue
        const to = Math.fround(d + cost(u, w.long))
        if (to >= far[u]) continue
        far[u] = to
        if (back) back[u] = c
        queue.push(to, u)
      }
    }
    return far
  }
  const far = spread([middle], (_, long) => long, null)
  const back = new Int32Array(kind.length).fill(-1)
  spread([middle], (u, long) => long * (deepest / deep[u]) ** 2, back)

  // The limbs, longest first. A line stops where it meets one before it.
  const size = Math.hypot(nx - 5, ny - 5, nz - 5)
  const taken = new Uint8Array(kind.length)
  const line = new Set<number>()
  const next = new Map<number, Set<number>>()
  const join = (a: number, b: number) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      let s = next.get(x)
      if (!s) next.set(x, (s = new Set()))
      s.add(y)
    }
  }
  const gap = (a: number, b: number) => Math.hypot(...minus(cellsAt(a, nx, nxy), cellsAt(b, nx, nxy)))
  // Two lines down one neck seldom share a cell: near a line laid, by its
  // depth there, is on it. The line's cell each such place goes to.
  const joins = new Int32Array(kind.length).fill(-1)
  const near = (c: number) => {
    const r = JOINS * deep[c], m = Math.floor(r)
    for (let z = -m; z <= m; z++) for (let y = -m; y <= m; y++) for (let x = -m; x <= m; x++) {
      const u = c + x + nx * y + nxy * z
      if (x * x + y * y + z * z <= r * r && joins[u] < 0) joins[u] = c
    }
  }
  /** The middle line from a limb's end to the first line it meets. */
  const wayBack = (tip: number): number[] => {
    const path = [tip]
    for (;;) {
      const c = path.at(-1)!, on = joins[c]
      if (on >= 0) {
        if (on !== c) path.push(on)
        return path
      }
      path.push(back[c])
    }
  }
  const lay = (path: number[]) => {
    path.forEach((c, i) => {
      line.add(c)
      if (i > 0) join(c, path[i - 1])
    })
    // The deepest first, for the balls of the shallow not to claim its middle.
    for (const c of [...path].sort((a, b) => deep[b] - deep[a])) near(c)
  }
  const take = (c: number, r: number) => {
    const m = Math.ceil(r), x0 = c % nx, y0 = Math.floor((c % nxy) / nx), z0 = Math.floor(c / nxy)
    for (let z = Math.max(0, z0 - m); z <= Math.min(nz - 1, z0 + m); z++) for (let y = Math.max(0, y0 - m); y <= Math.min(ny - 1, y0 + m); y++) for (let x = Math.max(0, x0 - m); x <= Math.min(nx - 1, x0 + m); x++) {
      if ((x - x0) ** 2 + (y - y0) ** 2 + (z - z0) ** 2 <= r * r) taken[x + nx * y + nxy * z] = 1
    }
  }
  lay([middle])
  take(middle, TAKES_IN * deepest)
  const order: number[] = []
  for (let c = 0; c < kind.length; c++) if (far[c] < Infinity && kind[c] !== AIR) order.push(c)
  order.sort((a, b) => far[b] - far[a])
  const found: { tip: number; counts: number }[] = []
  for (const tip of order) {
    if (found.length >= 3 * MOST_LIMBS) break
    if (taken[tip] || barred[tip]) continue
    const path = wayBack(tip)
    const end = path.at(-1)!
    // How far it stands out of what it leaves, where the line is well inside.
    let out = 0
    for (let i = 1; i < path.length; i++) out += gap(path[i], path[i - 1])
    const stands = (out - deep[end]) / size
    for (const c of path) take(c, TAKES_IN * deep[c] + 1)
    if (stands < STANDS_OUT) continue
    lay(path)
    const thick = path.slice(0, Math.ceil(path.length / 2)).map((c) => deep[c]).sort((a, b) => a - b)
    found.push({ tip, counts: stands * Math.sqrt(thick[Math.floor(thick.length / 2)] / deepest) })
  }
  found.sort((a, b) => b.counts - a.counts)
  let count = lines !== null ? Math.max(0, lines - wings.size) : Math.min(USUAL_LIMBS, found.filter((x) => x.counts >= COUNTS).length)
  // Not one of a pair without the other: those that count for as much go too.
  if (lines === null) while (count > 0 && count < Math.min(MOST_LIMBS, found.length) && found[count].counts > 0.88 * found[count - 1].counts) count++
  const tips = found.slice(0, Math.min(count, MOST_LIMBS)).map((x) => x.tip)
  // Their lines alone.
  line.clear()
  next.clear()
  joins.fill(-1)
  lay([middle])
  const starts = [...tips, ...wings.keys()]
  for (const c of starts) lay(wayBack(c))
  if (starts.length === 0) return { joints: [{ parent: null, at: place(middle) }], limbs: 0 }

  // The first joint: where the ways to all the ends are shortest together,
  // the deeper the better among places about as good.
  const total = new Map<number, number>([...line].map((c) => [c, 0]))
  const walk = (from: number, visit: (c: number, d: number, by: number) => void) => {
    const seen = new Set([from]), queue: [number, number, number][] = [[from, 0, -1]]
    for (let i = 0; i < queue.length; i++) {
      const [c, d, by] = queue[i]
      visit(c, d, by)
      for (const u of next.get(c) ?? []) {
        if (seen.has(u)) continue
        seen.add(u)
        queue.push([u, d + gap(u, c), c])
      }
    }
  }
  for (const t of starts) walk(t, (c, d) => total.set(c, total.get(c)! + d))
  const least = Math.min(...total.values())
  let root = middle
  let best = -Infinity
  for (const [c, sum] of total) {
    const good = deep[c] / deepest - (12 * (sum - least)) / (size * starts.length)
    if (good > best) [root, best] = [c, good]
  }

  // The tree from there: each line cell's way back, and how far.
  const by = new Map<number, number>(), along = new Map<number, number>()
  walk(root, (c, d, b) => {
    by.set(c, b)
    along.set(c, d)
  })
  const kids = new Map<number, number>()
  for (const b of by.values()) if (b >= 0) kids.set(b, (kids.get(b) ?? 0) + 1)
  // The deepest place is an end as well, where it is not on the way to one: a
  // head larger than its body.
  const ends = [...starts, middle].filter((t, i, all) => (wings.has(t) || (t !== root && !(kids.get(t) ?? 0))) && all.indexOf(t) === i)
  if (wanted !== null && lines !== null && lines > 1 && ends.length > wanted) {
    const fewer = suggestSkeleton(positions, indices, wanted, cells, lines - 1, kinds)
    if (fewer.limbs >= wanted) return fewer
  }
  const joints: Suggestion['joints'] = [{ parent: null, at: smooth(root) }]
  const known = new Map<number, number>([[root, 0]])
  /** A place on the lines, evened out over its neighbours along them. */
  function smooth(c: number): Vec3 {
    const sum: Vec3 = [0, 0, 0]
    let n = 0
    const ring = new Set([c])
    for (let round = 0; round < 3; round++) for (const u of [...ring]) for (const v of next.get(u) ?? []) ring.add(v)
    for (const u of ring) {
      const p = place(u)
      for (let k = 0; k < 3; k++) sum[k] += p[k]
      n++
    }
    return sum.map((x) => x / n) as Vec3
  }
  for (const end of ends.sort((a, b) => along.get(b)! - along.get(a)!)) {
    const path: number[] = []
    for (let c = end; c >= 0; c = by.get(c)!) path.push(c)
    path.reverse()
    // The last place on the way that has a joint, or where others branch off
    // well away from it: that one is a joint too, shared by them.
    let from = 0
    for (let i = 1; i < path.length; i++) {
      const c = path[i]
      if (known.has(c)) from = i
      else if ((kids.get(c) ?? 0) > 1 && along.get(c)! - along.get(path[from])! > 1.1 * deep[path[from]] && along.get(end)! - along.get(c)! > 1.5 * deep[c]) {
        joints.push({ parent: known.get(path[from])!, at: smooth(c) })
        known.set(c, joints.length - 1)
        from = i
      }
    }
    const wing = wings.get(end)
    if (wing) {
      for (const at of wing.joints) joints.push({ parent: at === wing.joints[0] ? known.get(path[from])! : joints.length - 1, at })
      continue
    }
    const rest = path.slice(from)
    const at = rest.map((c) => along.get(c)! - along.get(rest[0])!)
    const long = at.at(-1)!
    // The limb begins where the line has come out of the body: no longer
    // much deeper than it is further on.
    const outer = rest.slice(Math.floor(rest.length * 0.35)).map((c) => deep[c]).sort((a, b) => a - b)
    const usual = outer[Math.floor(outer.length / 2)]
    let s = rest.findIndex((c, i) => at[i] > 0.15 * long && deep[c] <= 1.35 * usual)
    if (s < 0 || at[s] > 0.6 * long) s = rest.findIndex((_, i) => at[i] >= 0.4 * long)
    const index = (d: number) => rest.findIndex((_, i) => at[i] >= d)
    // A head nods at its neck.
    if (end === middle) s = index(0.35 * long)
    let hang = known.get(rest[0])!
    const put = (i: number) => {
      const at = smooth(rest[i])
      // Two joints in one spot help nobody.
      if (Math.hypot(...minus(at, joints[hang].at)) < 0.6 * usual * h && i !== last && end !== middle) return
      joints.push({ parent: hang, at })
      hang = joints.length - 1
    }
    // The end joint a little inside the end.
    const last = index(long - Math.min(0.6 * usual, 0.1 * long))
    const reach = at[last] - at[s]
    put(s)
    // A stub, a head say, only nods; a limb has a knee; a tail bends all along.
    const bends = reach < 3.2 * usual ? 0 : reach < 9 * usual ? 1 : 2
    if (bends === 1) put(knee(rest, at, s, last))
    else for (let b = 1; b <= bends; b++) put(index(at[s] + (reach * b) / (bends + 1)))
    put(last)
  }
  evenSides(joints, body, barred)
  return { joints, limbs: joints.filter((_, i) => i > 0 && !joints.some((j) => j.parent === i)).length }

  /** Where a limb bends most, if it bends; else halfway. */
  function knee(rest: number[], at: number[], s: number, e: number): number {
    const a = place(rest[s]), b = place(rest[e]), u = minus(b, a), len = Math.hypot(...u)
    let most = 0, where = -1
    for (let i = s + 1; i < e; i++) {
      const f = (at[i] - at[s]) / (at[e] - at[s])
      if (f < 0.3 || f > 0.7) continue
      const w = minus(place(rest[i]), a), k = (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]) / (len * len || 1)
      const off = Math.hypot(w[0] - k * u[0], w[1] - k * u[1], w[2] - k * u[2])
      if (off > most) [most, where] = [off, i]
    }
    if (where >= 0 && most > 0.08 * len) return where
    return rest.findIndex((_, i) => at[i] >= (at[s] + at[e]) / 2)
  }
}

const cellsAt = (c: number, nx: number, nxy: number): Vec3 => [c % nx, Math.floor((c % nxy) / nx), Math.floor(c / nxy)]
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** Most figures are made the same on both sides: where this one is, joints
 *  that nearly mirror each other are made to, and those nearly in the middle
 *  put there. */
function evenSides(joints: Suggestion['joints'], body: Body, barred: Uint8Array): void {
  const { lo, h, nx, ny, nz, kind } = body
  const sides = sidesOf(body, 0.9)
  if (!sides) return
  const { near } = sides
  const off = (p: Vec3, q: Vec3) => Math.hypot(...minus(p, q))
  const twin = joints.map(({ at }, i) => {
    const m = across(sides, at)
    // The first is in the middle, whatever else is near.
    if (i === 0 && off(at, m) < 2 * near) return 0
    let to = -1, d = near
    joints.forEach((j, i) => {
      const o = off(j.at, m)
      if (o < d) [to, d] = [i, o]
    })
    return to
  })
  const was = joints.map((j) => j.at)
  const at = (p: Vec3) => {
    const [x, y, z] = p.map((v, k) => Math.floor((v - lo[k]) / h))
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return AIR
    const c = x + nx * y + nx * ny * z
    // What was said to have no joints is given none from the other side.
    return barred[c] ? AIR : kind[c]
  }
  const leads = new Set(joints.map((j) => j.parent))
  joints.forEach((j, i) => {
    if (twin[i] < 0 || twin[twin[i]] !== i) return
    const m = across(sides, was[twin[i]])
    j.at = was[i].map((x, k) => (x + m[k]) / 2) as Vec3
  })
  // A limb found on one side alone: a tip that leaves the middle by itself is
  // a corner of something wide, and goes to its middle; any other is made on
  // the other side as well, where there is body for it.
  const other = new Map<number, number>()
  const n0 = joints.length
  for (let i = 0; i < n0; i++) {
    const { parent, at: p } = joints[i]
    if (twin[i] >= 0) {
      other.set(i, twin[twin[i]] === i ? twin[i] : i)
      continue
    }
    if (parent === null) continue
    const m = across(sides, p), mid = p.map((x, k) => (x + m[k]) / 2) as Vec3
    if (twin[parent] === parent && !leads.has(i) && at(mid) !== AIR) joints[i].at = mid
    else if (other.has(parent) && at(m) !== AIR) {
      joints.push({ parent: other.get(parent)!, at: m })
      other.set(i, joints.length - 1)
    }
  }
}
