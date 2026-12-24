// SPDX-License-Identifier: AGPL-3.0-only
// How far each vertex of the model is from each joint's bones, measured
// through the inside of the body rather than straight across the air: an arm
// held against the belly is near the belly's bones as the crow flies, but a
// long way round through the shoulder, and must not be pulled along by them.
//
// The body is filled with small cells: those the surface passes through, and
// those the air outside cannot get to. From the cells each joint's bones run
// through, the distance spreads from cell to cell: straight from the bone as
// far as the body lies between, and from there on round the corner — the
// search is Lazy Theta* (Nash, Koenig and Tovey, 2010). Going by steps
// between cells alone would be out by a tenth in most directions, enough to
// put the line between two bones in the wrong place far from them. A model with holes in its
// surface fills up with air and is measured along its surface alone.
//
// A limb moves what is about it, not whatever has no nearer bone: what lies
// further from its bones than half as much again as it is thick, and can be got to from
// the still body without going through a limb, it lets go of. Toes and ears
// cannot be got to so, and stay with their limb however far they stand out. Nor
// is any of a wing let go of that has a joint in it: it is far broader than a
// limb is thick.

import type { Vec3 } from '../../../src/core/types'
import { Queue } from '../../../src/paint/spread'
import { AIR, BODY, fillBody, waysOf, type Body } from './body'
import { depthOf, wingsOf } from './wings'

/** About this many cells over the model's box. */
const CELLS = 1.2e6
/** Rounds of evening out the distances between neighbouring cells. */
const EVEN = 8
/** Many joints are measured in fewer cells, for the wait to stay short. */
const FEW_JOINTS = 6
const LEAST_CELLS = 4e5
/** A joint this many cells from a wing is in it. */
const IN_WING = 2.5
/** A wing bends over about this share of its breadth to either side. */
const WING_BEND = 0.2
/** A limb less thick than this share of its breadth is flat. */
const FLAT = 0.2
/** A limb grows thicker towards its root by at most this much for its length. */
const THICKER = 0.35
/** A limb has all of what is within this many times its thickness, */
const HAS = 1.5
/** and lets go of the rest over this many more, counted along the body. */
const LETS_GO = 1

export interface BoneGroup {
  /** The joint that turns these bones. */
  joint: number
  /** The bones that lead on from it, end to end. */
  bones: [Vec3, Vec3][]
}

export interface Binding {
  /** The joint each column of `far` belongs to. */
  joints: number[]
  /** vertices × joints: how far, through the body. */
  far: Float32Array
  /** How far the limbs let go of each vertex: 0 theirs, 1 the still body's. */
  loose: Float32Array
  /** How thick the body is about each of the joints: from its middle to the
   *  surface. */
  thick: number[]
  /** The size of a cell: distances are no finer than this. */
  cell: number
}

const alongBone = (p: Vec3, a: Vec3, b: Vec3): number => {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
  const len = ux * ux + uy * uy + uz * uz
  const k = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy + (p[2] - a[2]) * uz) / len)) : 0
  return Math.hypot(p[0] - a[0] - k * ux, p[1] - a[1] - k * uy, p[2] - a[2] - k * uz)
}

export function bindDistances(positions: Float32Array, indices: Uint32Array, groups: readonly BoneGroup[], cells = Math.max(LEAST_CELLS, Math.min(CELLS, (CELLS * FEW_JOINTS) / groups.length))): Binding {
  const n = positions.length / 3
  const filled = fillBody(positions, indices, cells, groups.flatMap((g) => g.bones.flat()))
  const { lo, h, nx, ny, kind } = filled
  const nxy = nx * ny
  // A bone that runs out of the body — across a bent elbow, say — is still
  // a way through. Everything from here is in cells, the grid's corner at 0.
  const inCells = (p: Vec3): Vec3 => [(p[0] - lo[0]) / h, (p[1] - lo[1]) / h, (p[2] - lo[2]) / h]
  const bones = groups.map((g) => g.bones.map(([a, b]): [Vec3, Vec3] => [inCells(a), inCells(b)]))
  const middle = (c: number): Vec3 => [(c % nx) + 0.5, Math.floor((c % nxy) / nx) + 0.5, Math.floor(c / nxy) + 0.5]
  const wings = groups.length > 1 ? wingsOf(filled, depthOf(filled)).map((w) => w.cells) : []
  const seeds = bones.map((list) => {
    const at = new Map<number, number>()
    list.forEach(([a, b], bone) => {
      const steps = Math.max(1, Math.ceil(2 * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])))
      for (let i = 0; i <= steps; i++) {
        const k = i / steps
        const c = Math.floor(a[0] + (b[0] - a[0]) * k) + nx * Math.floor(a[1] + (b[1] - a[1]) * k) + nxy * Math.floor(a[2] + (b[2] - a[2]) * k)
        kind[c] = BODY
        at.set(c, bone)
      }
    })
    return at
  })

  // The body's cells, numbered; and the 26 ways from one to the next.
  const number = new Int32Array(kind.length).fill(-1)
  let body = 0
  for (let c = 0; c < kind.length; c++) if (kind[c] !== AIR) number[c] = body++
  const cellOf = new Int32Array(body)
  for (let c = 0; c < kind.length; c++) if (number[c] >= 0) cellOf[number[c]] = c
  const around = waysOf(filled)
  const ways = around.map((w) => w.on), step = around.map((w) => w.step)

  const g = groups.length
  const far = new Float32Array(n * g)
  // Each group's distances by cell, squared.
  const squares: Float32Array[] = []
  const d = new Float32Array(body)
  // What each cell is measured straight to: a bone, by its number, or the
  // cell where the way turns a corner, as −1 − its number.
  const to = new Int32Array(body), via = new Int32Array(body)
  const closed = new Uint8Array(body)
  const even = new Float32Array(body)
  const sides = [1, -1, nx, -nx, nxy, -nxy]
  for (let k = 0; k < g; k++) {
    d.fill(Infinity)
    closed.fill(0)
    /** The point a cell at (x, y, z) is measured to, into `goal`. */
    const goal: Vec3 = [0, 0, 0]
    const aim = (x: number, y: number, z: number, target: number): number => {
      if (target < 0) {
        const c = cellOf[-1 - target]
        goal[0] = (c % nx) + 0.5
        goal[1] = Math.floor((c % nxy) / nx) + 0.5
        goal[2] = Math.floor(c / nxy) + 0.5
        return d[-1 - target] + Math.hypot(goal[0] - x, goal[1] - y, goal[2] - z)
      }
      const [a, b] = bones[k][target]
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], len = ux * ux + uy * uy + uz * uz
      const s = len > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy + (z - a[2]) * uz) / len)) : 0
      goal[0] = a[0] + s * ux
      goal[1] = a[1] + s * uy
      goal[2] = a[2] + s * uz
      return Math.hypot(goal[0] - x, goal[1] - y, goal[2] - z)
    }
    /** Whether the body lies all the way from there to `goal`. */
    const clear = (x: number, y: number, z: number): boolean => {
      const steps = Math.ceil(Math.hypot(goal[0] - x, goal[1] - y, goal[2] - z))
      const sx = (goal[0] - x) / steps, sy = (goal[1] - y) / steps, sz = (goal[2] - z) / steps
      for (let i = 1; i < steps; i++) if (kind[Math.floor(x + i * sx) + nx * Math.floor(y + i * sy) + nxy * Math.floor(z + i * sz)] === AIR) return false
      return true
    }
    // Cells are taken a band of distance at a time, one cell wide, rather
    // than strictly nearest first: no queue has to be sorted, and what that
    // costs is well within a cell.
    const bands: number[][] = []
    const push = (u: number, band: number) => void (bands[band] ??= []).push(u)
    for (const [c, bone] of seeds[k]) {
      const u = number[c], p = middle(c)
      d[u] = aim(p[0], p[1], p[2], bone)
      to[u] = bone
      via[u] = -1
      push(u, 0)
    }
    for (let band = 0; band < bands.length; band++) {
      const list = bands[band]
      if (!list) continue
      for (let i = 0; i < list.length; i++) {
        const u = list[i]
        if (closed[u] || d[u] >= band + 2) continue
        const c = cellOf[u]
        const x = (c % nx) + 0.5, y = Math.floor((c % nxy) / nx) + 0.5, z = Math.floor(c / nxy) + 0.5
        // Taken to be in a straight line until now; if it is not, the way
        // turns at the cell it was reached from.
        if (via[u] >= 0) {
          aim(x, y, z, to[u])
          if (!clear(x, y, z)) {
            to[u] = -1 - via[u]
            d[u] = aim(x, y, z, to[u])
            if (d[u] >= band + 1) {
              push(u, Math.floor(d[u]))
              via[u] = -1
              continue
            }
          }
        }
        closed[u] = 1
        for (let w = 0; w < 26; w++) {
          const v = number[c + ways[w]]
          if (v < 0 || closed[v]) continue
          const dv = aim(x + step[w][0], y + step[w][1], z + step[w][2], to[u])
          if (dv < d[v] - 1e-4) {
            d[v] = dv
            to[v] = to[u]
            via[v] = u
            push(v, Math.max(band, Math.floor(dv)))
          }
        }
      }
      bands[band] = undefined as unknown as number[]
    }
    // A part standing apart from the rest is not reached through it: straight
    // across, then.
    for (let u = 0; u < body; u++) {
      if (d[u] !== Infinity) continue
      const p = middle(cellOf[u])
      let best = Infinity
      for (const [a, b] of bones[k]) best = Math.min(best, alongBone(p, a, b))
      d[u] = best
    }
    // Where the way round a corner takes over from the straight one, cells side
    // by side can be a cell or so apart, which far from the bones would fray
    // the line between two of them. Evened out, by the squares: their
    // difference between two bones is what core/skin.ts reads that line off,
    // and evening leaves it where it is.
    for (let u = 0; u < body; u++) d[u] *= d[u]
    let from = d, into = even
    for (let round = 0; round < EVEN; round++) {
      for (let u = 0; u < body; u++) {
        const c = cellOf[u]
        let sum = from[u], count = 1
        for (let w = 0; w < 6; w++) {
          const v = number[c + sides[w]]
          if (v < 0) continue
          sum += from[v]
          count++
        }
        into[u] = sum / count
      }
      ;[from, into] = [into, from]
    }
    squares.push(from.slice())
  }
  const folds = foldWings(filled, number, bones, squares, wings)
  const loose = new Float32Array(n)
  const fields = [...squares, letGo(filled, cellOf, number, bones, squares, wings)]
  for (let k = 0; k <= g; k++) {
    const from = fields[k]
    // Read between the cells round each vertex, so that it changes smoothly.
    for (let v = 0; v < n; v++) {
      const x = (positions[v * 3] - lo[0]) / h - 0.5, y = (positions[v * 3 + 1] - lo[1]) / h - 0.5, z = (positions[v * 3 + 2] - lo[2]) / h - 0.5
      const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z)
      let sum = 0, total = 0
      for (let i = 0; i < 8; i++) {
        const dx = i & 1, dy = (i >> 1) & 1, dz = i >> 2
        const u = number[x0 + dx + nx * (y0 + dy) + nxy * (z0 + dz)]
        if (u < 0) continue
        const w = (dx ? x - x0 : 1 - x + x0) * (dy ? y - y0 : 1 - y + y0) * (dz ? z - z0 : 1 - z + z0) + 1e-6
        sum += w * from[u]
        total += w
      }
      if (k === g) loose[v] = sum / total
      else far[v * g + k] = Math.sqrt(sum / total) * h
    }
  }
  const thick = groups.map(({ bones: [[at]] }, k) => {
    if (folds.has(k)) return folds.get(k)! * h
    const off = (v: number) => Math.hypot(positions[v * 3] - at[0], positions[v * 3 + 1] - at[1], positions[v * 3 + 2] - at[2])
    let least = Infinity
    for (let v = 0; v < n; v++) least = Math.min(least, off(v))
    // A joint is seldom quite in the middle: what is near it on every side.
    let sum = 0, count = 0
    for (let v = 0; v < n; v++) {
      const o = off(v)
      if (o > 1.5 * least + h) continue
      sum += o
      count++
    }
    return Math.max(sum / count, h)
  })
  return { joints: groups.map((x) => x.joint), far, loose, thick, cell: h }
}

/** How far the body goes on round a bone, square to it, at places along it: in
 *  cells, the middle of the ways it goes; but a wing is as thick as it is
 *  broad, or it would let go of its own edges. */
function roomAlong({ nx, ny, nz, kind }: Body, [a, b]: [Vec3, Vec3]): number[] {
  const u = [0, 1, 2].map((k) => b[k] - a[k]), long = Math.hypot(...u) || 1
  const w = Math.abs(u[0]) < 0.8 * long ? [1, 0, 0] : [0, 1, 0]
  const cross = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
  const unit = (p: number[]) => p.map((x) => x / (Math.hypot(...p) || 1))
  const s = unit(cross(u, w)), t = unit(cross(u, s))
  const HALF = 16
  const count = Math.max(2, Math.min(24, Math.ceil(long / 2)))
  const room = Array.from({ length: count }, (_, i) => {
    // From the middle of a cell, not from the line between two.
    const p = [0, 1, 2].map((k) => Math.floor(a[k] + (u[k] * i) / (count - 1)) + 0.5)
    const goes = Array.from({ length: 2 * HALF }, (_, r) => {
      const c = Math.cos((r * Math.PI) / HALF), e = Math.sin((r * Math.PI) / HALF)
      const d = [0, 1, 2].map((k) => c * s[k] + e * t[k])
      for (let go = 1; ; go++) {
        const x = Math.floor(p[0] + go * d[0]), y = Math.floor(p[1] + go * d[1]), z = Math.floor(p[2] + go * d[2])
        if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || kind[x + nx * y + nx * ny * z] === AIR) return go
      }
    })
    const halves = goes.slice(0, HALF).map((x, r) => (x + goes[r + HALF]) / 2)
    const broad = Math.max(...halves)
    return Math.min(...halves) < FLAT * broad ? broad : goes.sort((x, y) => x - y)[HALF]
  })
  // A hip's bone starts deep in the body. A limb grows thicker towards its
  // root, but little by little: a jump is where the body begins.
  const step = long / (count - 1)
  for (let i = count - 2; i >= 0; i--) room[i] = Math.min(room[i], room[i + 1] + THICKER * step)
  return room.map((r) => Math.max(2, r))
}

/** A wing folds along a line across it, square between the bones at a joint.
 *  Going by which bone is nearer, its corners beyond the joint, as far from
 *  the one as from the other, would go with either by a hair. Within a wing
 *  the distances of the limb's bones, one after another, are therefore made
 *  to differ by how far a cell is from those lines. Returned is how thick, in
 *  cells, each joint so folded is to be taken for. */
function foldWings({ nx, ny }: Body, number: Int32Array, bones: [Vec3, Vec3][][], squares: Float32Array[], wings: number[][]): Map<number, number> {
  const nxy = nx * ny, folds = new Map<number, number>()
  const place = (c: number): Vec3 => [(c % nx) + 0.5, Math.floor((c % nxy) / nx) + 0.5, Math.floor(c / nxy) + 0.5]
  const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const unit = (v: Vec3): Vec3 => v.map((x) => x / (Math.hypot(...v) || 1)) as Vec3
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  for (const cells of wings) {
    const at = cells.map(place)
    const within = (p: Vec3) => at.some((c) => Math.hypot(...minus(c, p)) < IN_WING)
    // The groups with one bone, both its ends in this wing, in a row: each
    // begins where the one before it ends. Where fingers spread, none is.
    const own = bones.flatMap((list, k) => (k > 0 && list.length === 1 && within(list[0][0]) && within(list[0][1]) ? [k] : []))
    const after = (k: number) => own.filter((i) => Math.hypot(...minus(bones[i][0][0], bones[k][0][1])) === 0)
    const first = own.filter((k) => !own.some((i) => after(i).includes(k)))
    if (first.length !== 1) continue
    const row = [first[0]]
    while (after(row.at(-1)!).length === 1) row.push(after(row.at(-1)!)[0])
    if (row.length < 2 || row.length !== own.length) continue
    // How far beyond each line a cell is.
    const past = row.slice(1).map((k, i) => {
      const joint = bones[k][0][0], along = unit(minus(joint, bones[row[i]][0][0])), on = unit(minus(bones[k][0][1], joint))
      const across = unit([along[0] + on[0], along[1] + on[1], along[2] + on[2]])
      const far = at.map((p) => dot(minus(p, joint), across))
      // The breadth along the line: as of a stick with its cells spread so.
      const near = at.filter((_, c) => Math.abs(far[c]) < 1.5)
      const mean = [0, 1, 2].map((a) => near.reduce((s, p) => s + p[a], 0) / (near.length || 1)) as Vec3
      folds.set(k, Math.max(1, WING_BEND * Math.sqrt((12 * near.reduce((s, p) => s + Math.hypot(...minus(p, mean)) ** 2, 0)) / (near.length || 1))))
      return far
    })
    cells.forEach((c, i) => {
      const u = number[c], least = Math.min(...row.map((k) => squares[k][u]))
      // The bone it is on: beyond every line up to there.
      let on = 0
      while (on < past.length && past[on][i] > 0) on++
      row.forEach((k, j) => {
        const off = j < on ? past[j][i] : j > on ? past[j - 1][i] : 0
        squares[k][u] = least + off * off
      })
    })
  }
  return folds
}

/** How far the limbs let go of each cell, 0 to 1: see the top. The first
 *  group is the still body's. */
function letGo(body: Body, cellOf: Int32Array, number: Int32Array, bones: [Vec3, Vec3][][], squares: Float32Array[], wings: number[][]): Float32Array {
  const { nx, ny } = body, nxy = nx * ny, n = cellOf.length
  const loose = new Float32Array(n)
  if (squares.length < 2) return loose
  const rooms = bones.map((list) => list.map((b) => roomAlong(body, b)))
  /** The thickness of a group's nearest bone, at its place nearest a cell. */
  const roomAt = (k: number, u: number): number => {
    const c = cellOf[u], x = (c % nx) + 0.5, y = Math.floor((c % nxy) / nx) + 0.5, z = Math.floor(c / nxy) + 0.5
    let best = Infinity, room = 1
    for (let i = 0; i < bones[k].length; i++) {
      const [a, b] = bones[k][i]
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], len = ux * ux + uy * uy + uz * uz
      const s = len > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy + (z - a[2]) * uz) / len)) : 0
      const d = (a[0] + s * ux - x) ** 2 + (a[1] + s * uy - y) ** 2 + (a[2] + s * uz - z) ** 2
      if (d >= best) continue
      best = d
      const r = rooms[k][i], at = s * (r.length - 1), j = Math.min(r.length - 2, Math.floor(at))
      room = r[j] + (r[j + 1] - r[j]) * (at - j)
    }
    return room
  }
  // The limbs proper, and what is got to without going through one.
  const HELD = 1, FREE = 2
  const state = new Uint8Array(n)
  const width = new Float32Array(n)
  const stack: number[] = []
  // A joint is in a wing, or as good as.
  const joints = bones.slice(1).flat().map(([, end]) => end)
  const inWing = (cells: number[]) => cells.some((c) => joints.some((p) => Math.hypot((c % nx) + 0.5 - p[0], Math.floor((c % nxy) / nx) + 0.5 - p[1], Math.floor(c / nxy) + 0.5 - p[2]) < IN_WING))
  for (const cells of wings) if (inWing(cells)) for (const c of cells) {
    const u = number[c]
    let k = 1
    for (let i = 2; i < squares.length; i++) if (squares[i][u] < squares[k][u]) k = i
    state[u] = HELD
    width[u] = LETS_GO * roomAt(k, u)
  }
  for (let u = 0; u < n; u++) {
    if (state[u] === HELD) continue
    let nearest = 0
    for (let k = 1; k < squares.length; k++) {
      if (squares[k][u] >= squares[0][u]) continue
      nearest = k
      const room = roomAt(k, u)
      if (squares[k][u] > (HAS * room) ** 2) continue
      state[u] = HELD
      width[u] = Math.max(width[u], LETS_GO * room)
    }
    if (nearest === 0) {
      state[u] = FREE
      stack.push(u)
    }
  }
  const sides = [1, -1, nx, -nx, nxy, -nxy]
  while (stack.length > 0) {
    const c = cellOf[stack.pop()!]
    for (const on of sides) {
      const v = number[c + on]
      if (v < 0 || state[v] !== 0) continue
      state[v] = FREE
      stack.push(v)
    }
  }
  // Outward from the limbs, so that they let go evenly wherever they end.
  const away = new Float32Array(n).fill(Infinity)
  const queue = new Queue()
  for (let u = 0; u < n; u++) {
    if (state[u] !== HELD) continue
    away[u] = 0
    if (sides.some((on) => state[number[cellOf[u] + on]] === FREE)) queue.push(0, u)
  }
  const ways = waysOf(body)
  while (queue.size > 0) {
    const u = queue.pop()
    if (queue.top > away[u]) continue
    for (const w of ways) {
      const v = number[cellOf[u] + w.on]
      if (v < 0 || state[v] !== FREE) continue
      // Counted in the width it lets go over there.
      const to = Math.fround(away[u] + w.long / width[u])
      if (to >= away[v] || to > 1) continue
      away[v] = to
      width[v] = width[u]
      queue.push(to, v)
    }
  }
  for (let u = 0; u < n; u++) {
    if (state[u] !== FREE) continue
    const x = Math.min(1, away[u])
    loose[u] = x * x * (3 - 2 * x)
  }
  return loose
}
