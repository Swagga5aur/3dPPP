// SPDX-License-Identifier: AGPL-3.0-only
// Colours painted on the scan, by triangle, finer than the scan's own
// triangles where a brush's edge runs across them.
//
// Every triangle of the scan holds one colour label (0 bare, k the palette's
// colour k − 1) — or, where a brush's edge has crossed it, four children
// made by cutting it at its edges' midpoints, each again a label or four
// children of its own. The scan's mesh is never touched: the children are
// only places on its triangles, the same cut every time, so they are found
// again from the triangle's corners whatever pose the scan is in, and the
// colours survive an alignment baked into its vertices.
//
// A triangle is cut only where the brush's edge crosses it, and only until
// its pieces are smaller than a fraction of the brush: a face of a CAD export
// that is two triangles takes a round dab with a clean edge, and a dense scan
// whose triangles are already smaller than that is painted triangle by
// triangle, as it is. Pieces left one colour on all four sides are joined
// again, so a triangle painted over whole goes back to a single label.

import { MAX_COLOURS } from './palette'

export type V3 = [number, number, number]

/** A triangle's colour: a label, or its four children — corner a, corner b,
 *  corner c, and the middle one (see quarters). */
export type PaintNode = number | PaintNode[]

/** The deepest a triangle is cut: 4¹² pieces at most, along the brush's
 *  edge only — past what any brush on screen can tell apart. */
export const MAX_DEPTH = 12

/** A dab of the brush: a ball on the surface. */
export interface Dab {
  centre: V3
  radius: number
  /** Which way the surface faces where the brush is, or null for any:
   *  triangles turned further than 120° from it — the far side of a thin wall
   *  the ball reaches through — are left alone. */
  normal: V3 | null
  /** The label laid down: 0 takes the colour off. */
  label: number
  /** Pieces are cut until their longest edge is no longer than this. */
  finest: number
}

/** The far side of a thin wall faces more than this away from the brush:
 *  cos 120°. Across a sharp edge of the part, the face beyond is painted. */
const FACING = -0.5

/** The paint as it stood at a moment, kept by the undo history and written
 *  to a project. Never changed once made: a triangle's pieces are replaced,
 *  never edited in place, so a snapshot shares them with the paint it was
 *  taken of and copies only the labels of the whole triangles. */
export interface PaintSnapshot {
  /** Which mesh it was painted on: see TrianglePaint.key. */
  key: string
  flat: Uint8Array
  pieces: ReadonlyMap<number, PaintNode[]>
  paintedCount: number
}

export class TrianglePaint {
  readonly triangles: number
  /** The label of every triangle not cut into pieces. */
  private flat: Uint8Array
  /** The pieces of every triangle that is. A triangle's pieces are replaced
   *  whole on every change, never edited in place: snapshots share them. */
  private pieces = new Map<number, PaintNode[]>()
  /** How many triangles wear any colour, whole or in part. */
  private paintedCount = 0
  private grid: TriangleGrid | null = null
  private positions: Float32Array

  constructor(
    positions: Float32Array,
    readonly indices: Uint32Array,
  ) {
    this.positions = positions
    this.triangles = Math.floor(indices.length / 3)
    this.flat = new Uint8Array(this.triangles)
  }

  /** The scan's vertices moved — an alignment baked into them: the colours
   *  stay on the triangles they were painted on. */
  setPositions(positions: Float32Array): void {
    this.positions = positions
    this.grid = null
    this.normalCache = null
  }

  /** Sort the triangles by where they lie now, rather than on the first dab:
   *  a quarter of a second on two million triangles, better spent as the
   *  workspace opens than as a stroke begins. */
  prepare(): void {
    this.grid ??= new TriangleGrid(this.positions, this.indices)
  }

  vertexPositions(): Float32Array {
    return this.positions
  }

  /** Whether anything is painted. */
  get painted(): boolean {
    return this.paintedCount > 0
  }

  /** A triangle's colour: its label, or its pieces. */
  node(tri: number): PaintNode {
    return this.pieces.get(tri) ?? this.flat[tri]
  }

  /** Paint a dab; returns the triangles whose colour changed. */
  paint(dab: Dab): number[] {
    const r = dab.radius
    if (!(r > 0)) return []
    const label = clampLabel(dab.label)
    const grid = (this.grid ??= new TriangleGrid(this.positions, this.indices))
    const c = dab.centre
    const near = grid.query([c[0] - r, c[1] - r, c[2] - r], [c[0] + r, c[1] + r, c[2] + r])
    const ctx: PaintContext = { centre: c, r2: r * r, label, finest2: dab.finest * dab.finest }
    const changed: number[] = []
    for (const tri of near) {
      const [a, b, cc] = this.corners(tri)
      if (dab.normal && !facing(a, b, cc, dab.normal)) continue
      const before = this.node(tri)
      const after = paintNode(before, a, b, cc, 0, ctx)
      if (after === before) continue
      this.set(tri, after)
      changed.push(tri)
    }
    return changed
  }

  /** Give whole triangles a label — 0 takes the colour off — their pieces
   *  going with it. Returns those whose colour changed. */
  setTriangles(tris: Iterable<number>, label: number): number[] {
    const k = clampLabel(label)
    const changed: number[] = []
    for (const tri of tris) {
      if (tri < 0 || tri >= this.triangles || this.node(tri) === k) continue
      this.set(tri, k)
      changed.push(tri)
    }
    return changed
  }

  /** Give every label another: `map[k]` for label k, 0 taking the colour
   *  off — a colour taken out of the palette, those after it moving down.
   *  Returns the triangles whose colour changed. */
  relabel(map: ArrayLike<number>): number[] {
    const to = (n: PaintNode): PaintNode => (typeof n === 'number' ? (map[n] ?? n) : n.map(to))
    const changed: number[] = []
    for (let t = 0; t < this.triangles; t++) if (this.setNode(t, to(this.node(t)))) changed.push(t)
    return changed
  }

  /** Take every colour off. */
  clear(): void {
    this.flat.fill(0)
    this.pieces.clear()
    this.paintedCount = 0
  }

  private keyCache: string | null = null

  /** Which mesh this is the paint of: its count of triangles and a checksum
   *  of their corners — so a snapshot is put back only on the triangles it
   *  was painted on, and not on another version of the scan that happens to
   *  have as many. */
  get key(): string {
    if (this.keyCache === null) {
      let h = 0x811c9dc5
      for (let i = 0; i < this.indices.length; i++) h = Math.imul(h ^ this.indices[i], 0x01000193) >>> 0
      this.keyCache = `${this.triangles}:${h.toString(16)}`
    }
    return this.keyCache
  }

  /** The paint as it stands now, to keep. */
  snapshot(): PaintSnapshot {
    return { key: this.key, flat: this.flat.slice(), pieces: new Map(this.pieces), paintedCount: this.paintedCount }
  }

  /** Put a snapshot back; false, and nothing changed, when it was taken on
   *  another mesh. */
  restore(snapshot: PaintSnapshot): boolean {
    if (snapshot.key !== this.key || snapshot.flat.length !== this.triangles) return false
    this.flat.set(snapshot.flat)
    this.pieces = new Map(snapshot.pieces)
    this.paintedCount = snapshot.paintedCount
    return true
  }

  /** Give a triangle these pieces outright — a label for the whole, or its
   *  quarters as a PaintNode lays them out — any four quarters of one label
   *  joined. Returns whether its colours changed. */
  setNode(tri: number, node: PaintNode): boolean {
    if (tri < 0 || tri >= this.triangles) return false
    const join = (n: PaintNode, depth: number): PaintNode => {
      if (typeof n === 'number') return clampLabel(n)
      if (depth >= MAX_DEPTH || n.length !== 4) return clampLabel(firstLabel(n))
      const kids = n.map((k) => join(k, depth + 1))
      return kids.every((k) => typeof k === 'number' && k === kids[0]) ? kids[0] : kids
    }
    const next = join(node, 0)
    const before = this.node(tri)
    if (sameNode(before, next)) return false
    this.set(tri, next)
    return true
  }

  /** The label at a place on a triangle, given by its barycentric weights. */
  labelAt(tri: number, at: V3): number {
    const parts = triangleParts(this.node(tri))
    return parts.leaves[leafAt(parts.leaves, at)]?.label ?? 0
  }

  /**
   * Give `label` to the stretch of surface that wears the colour found at
   * `at` on triangle `seed` and is joined to it — bare surface as much as a
   * colour, so a fill inside a ring painted with the brush stops at the ring.
   * With `maxAngle` (degrees) it goes no further across an edge between two
   * triangles that turn by more than that: a face of the part, up to its
   * edges. Pieces join where they share a stretch of edge, inside a triangle
   * and across one to the next. Returns the triangles whose colour changed.
   */
  fill(seed: number, at: V3, label: number, maxAngle: number | null = null): number[] {
    if (seed < 0 || seed >= this.triangles) return []
    const k = clampLabel(label)
    const first = triangleParts(this.node(seed))
    const start = first.groupOf[leafAt(first.leaves, at)]
    if (start === undefined) return []
    const target = first.groups[start].label
    if (target === k) return []
    const neighbours = (this.neighbourCache ??= edgeNeighbours(this.indices, this.positions.length / 3))
    const normals = maxAngle === null ? null : (this.normalCache ??= faceNormals(this.positions, this.indices))
    const minCos = maxAngle === null ? -Infinity : Math.cos((Math.max(0, maxAngle) * Math.PI) / 180)
    const idx = this.indices
    // Whole triangles of one label are most of any scan: they are taken by a
    // flag and carried on a typed stack, a fill across two million of them
    // making no object for any. Only triangles cut into pieces keep their
    // groups, and which of those the fill took.
    const whole = new Uint8Array(this.triangles)
    const wholeTaken: number[] = []
    const parts = new Map<number, TriangleParts>()
    const taken = new Map<number, Set<number>>()
    let stack = new Int32Array(1024)
    let top = 0
    const push = (tri: number, group: number) => {
      if (top + 2 > stack.length) {
        const grown = new Int32Array(stack.length * 2)
        grown.set(stack)
        stack = grown
      }
      stack[top++] = tri
      stack[top++] = group
    }
    if (typeof this.node(seed) === 'number') {
      whole[seed] = 1
      wholeTaken.push(seed)
      push(seed, -1)
    } else {
      parts.set(seed, first)
      taken.set(seed, new Set([start]))
      push(seed, start)
    }
    // From triangle `tri` across its edge `e`, along the stretch lo–hi of it
    // read from the edge's lower-numbered vertex, as both sides read it.
    const reach = (tri: number, e: number, lo: number, hi: number) => {
      const across = neighbours[tri * 3 + e]
      if (across < 0) return
      if (normals) {
        const dot = normals[tri * 3] * normals[across * 3] + normals[tri * 3 + 1] * normals[across * 3 + 1] + normals[tri * 3 + 2] * normals[across * 3 + 2]
        if (dot < minCos) return
      }
      const node = this.node(across)
      if (typeof node === 'number') {
        if (node === target && !whole[across]) {
          whole[across] = 1
          wholeTaken.push(across)
          push(across, -1)
        }
        return
      }
      // The same edge, as the triangle across counts it.
      const a = idx[tri * 3 + e]
      const b = idx[tri * 3 + ((e + 1) % 3)]
      let back = -1
      for (let f = 0; f < 3; f++) {
        const p = idx[across * 3 + f]
        const q = idx[across * 3 + ((f + 1) % 3)]
        if ((p === a && q === b) || (p === b && q === a)) back = f
      }
      if (back < 0) return
      let theirs = parts.get(across)
      if (!theirs) parts.set(across, (theirs = triangleParts(node)))
      const forward = idx[across * 3 + back] < idx[across * 3 + ((back + 1) % 3)]
      let set = taken.get(across)
      theirs.groups.forEach((g, gi) => {
        if (g.label !== target || set?.has(gi)) return
        for (const s of g.edges) {
          if (s.edge !== back) continue
          const [l2, h2] = onEdge(s, forward)
          if (Math.min(hi, h2) - Math.max(lo, l2) > EDGE_OVERLAP) {
            if (!set) taken.set(across, (set = new Set()))
            set.add(gi)
            push(across, gi)
            break
          }
        }
      })
    }
    while (top > 0) {
      const group = stack[--top]
      const tri = stack[--top]
      if (group < 0) {
        for (let e = 0; e < 3; e++) reach(tri, e, 0, 1)
        continue
      }
      for (const span of parts.get(tri)!.groups[group].edges) {
        const a = idx[tri * 3 + span.edge]
        const b = idx[tri * 3 + ((span.edge + 1) % 3)]
        const [lo, hi] = onEdge(span, a < b)
        reach(tri, span.edge, lo, hi)
      }
    }
    const changed: number[] = []
    for (const tri of wholeTaken) {
      this.set(tri, k)
      changed.push(tri)
    }
    for (const [tri, groups] of taken) {
      const p = parts.get(tri)!
      const leaves = new Set<number>()
      p.leaves.forEach((_, i) => {
        if (groups.has(p.groupOf[i])) leaves.add(i)
      })
      const before = this.node(tri)
      const after = relabel(before, leaves, k, { next: 0 })
      if (after === before) continue
      this.set(tri, after)
      changed.push(tri)
    }
    return changed
  }

  /** The triangle across each edge, built on the first fill: the triangles
   *  never change under the paint. */
  private neighbourCache: Int32Array | null = null
  /** Each triangle's unit normal, built on the first fill with an angle, and
   *  again after the vertices move. */
  private normalCache: Float32Array | null = null

  /** Every painted piece of a triangle, as three places on it in barycentric
   *  coordinates — weights of its corners a, b and c — and its label. Bare
   *  pieces are left out. */
  forEachPiece(tri: number, visit: (a: V3, b: V3, c: V3, label: number) => void): void {
    walk(this.node(tri), [1, 0, 0], [0, 1, 0], [0, 0, 1], visit)
  }

  /** How many painted pieces a run of triangles holds. */
  countPieces(from: number, to: number): number {
    let n = 0
    for (let tri = from; tri < to; tri++) {
      const node = this.node(tri)
      n += typeof node === 'number' ? (node > 0 ? 1 : 0) : countPainted(node)
    }
    return n
  }

  private set(tri: number, node: PaintNode): void {
    const was = isPainted(this.node(tri))
    if (typeof node === 'number') {
      this.pieces.delete(tri)
      this.flat[tri] = node
    } else {
      this.pieces.set(tri, node)
      this.flat[tri] = 0
    }
    const is = isPainted(node)
    if (was !== is) this.paintedCount += is ? 1 : -1
  }

  private corners(tri: number): [V3, V3, V3] {
    const p = this.positions
    const i = this.indices
    const at = (v: number): V3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]
    return [at(i[tri * 3]), at(i[tri * 3 + 1]), at(i[tri * 3 + 2])]
  }
}

interface PaintContext {
  centre: V3
  r2: number
  label: number
  finest2: number
}

const clampLabel = (label: number): number => Math.max(0, Math.min(MAX_COLOURS, Math.trunc(label) || 0))

/** A triangle's four children, the corners' order kept so each faces as the
 *  triangle does: corner a's, corner b's, corner c's, then the middle. */
function quarters<T>(a: T, b: T, c: T, ab: T, bc: T, ca: T): [T, T, T][] {
  return [
    [a, ab, ca],
    [ab, b, bc],
    [ca, bc, c],
    [ab, bc, ca],
  ]
}

const mid = (p: V3, q: V3): V3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]

function paintNode(node: PaintNode, a: V3, b: V3, c: V3, depth: number, ctx: PaintContext): PaintNode {
  const { centre, r2, label } = ctx
  const ia = dist2(a, centre) <= r2
  const ib = dist2(b, centre) <= r2
  const ic = dist2(c, centre) <= r2
  // The ball is convex: with every corner in it, so is the whole piece.
  if (ia && ib && ic) return node === label ? node : label
  if (!ia && !ib && !ic && closestDist2(centre, a, b, c) > r2) return node
  // The brush's edge crosses the piece: a label is cut into four of itself,
  // unless it is already the one laid down or small enough to be decided
  // whole, by where its middle lies.
  let kids: PaintNode[]
  if (typeof node === 'number') {
    if (node === label) return node
    if (depth >= MAX_DEPTH || longestEdge2(a, b, c) <= ctx.finest2) {
      const m: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
      return dist2(m, centre) <= r2 ? label : node
    }
    kids = [node, node, node, node]
  } else kids = node
  const parts = quarters(a, b, c, mid(a, b), mid(b, c), mid(c, a))
  let changed = false
  const next = kids.map((kid, i) => {
    const after = paintNode(kid, parts[i][0], parts[i][1], parts[i][2], depth + 1, ctx)
    if (after !== kid) changed = true
    return after
  })
  // Nothing moved: the piece as it was — a label cut for nothing stays one.
  if (!changed) return node
  // One label on all four: the piece is whole again.
  const first = next[0]
  if (typeof first === 'number' && next.every((k) => k === first)) return first
  return next
}

function walk(node: PaintNode, a: V3, b: V3, c: V3, visit: (a: V3, b: V3, c: V3, label: number) => void): void {
  if (typeof node === 'number') {
    if (node > 0) visit(a, b, c, node)
    return
  }
  const parts = quarters(a, b, c, mid(a, b), mid(b, c), mid(c, a))
  for (let i = 0; i < 4; i++) walk(node[i], parts[i][0], parts[i][1], parts[i][2], visit)
}

/** Two stretches of edge share more than this, as a share of the edge, to
 *  join: touching at a point is not joined. */
const EDGE_OVERLAP = 1e-9

/** A stretch of one of a triangle's edges — edge e runs from corner e to
 *  corner e + 1 — from `lo` to `hi` along it. */
interface EdgeSpan {
  edge: number
  lo: number
  hi: number
}

/** A triangle's pieces in the order walk visits them, bare ones too, and
 *  which of them join: pieces of one label sharing a stretch of edge make a
 *  group, with the stretches of the triangle's own edges it reaches. */
interface TriangleParts {
  leaves: { a: V3; b: V3; c: V3; label: number }[]
  groupOf: number[]
  groups: { label: number; edges: EdgeSpan[] }[]
}

const WHOLE: EdgeSpan[] = [
  { edge: 0, lo: 0, hi: 1 },
  { edge: 1, lo: 0, hi: 1 },
  { edge: 2, lo: 0, hi: 1 },
]

function triangleParts(node: PaintNode): TriangleParts {
  if (typeof node === 'number') {
    return { leaves: [{ a: [1, 0, 0], b: [0, 1, 0], c: [0, 0, 1], label: node }], groupOf: [0], groups: [{ label: node, edges: WHOLE }] }
  }
  const leaves: TriangleParts['leaves'] = []
  const collect = (n: PaintNode, a: V3, b: V3, c: V3): void => {
    if (typeof n === 'number') {
      leaves.push({ a, b, c, label: n })
      return
    }
    const parts = quarters(a, b, c, mid(a, b), mid(b, c), mid(c, a))
    for (let i = 0; i < 4; i++) collect(n[i], parts[i][0], parts[i][1], parts[i][2])
  }
  collect(node, [1, 0, 0], [0, 1, 0], [0, 0, 1])
  // Every piece's edges lie on lines where one barycentric weight holds still
  // — at a dyadic value, which the halving computes exactly — so pieces that
  // share a stretch of edge put it on the same line, under the same key.
  const root = leaves.map((_, i) => i)
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]]
    return i
  }
  const lines = new Map<string, { leaf: number; lo: number; hi: number }[]>()
  const boundary: (EdgeSpan & { leaf: number })[] = []
  leaves.forEach((leaf, li) => {
    const corners = [leaf.a, leaf.b, leaf.c]
    for (let e = 0; e < 3; e++) {
      const p = corners[e]
      const q = corners[(e + 1) % 3]
      const i = p[0] === q[0] ? 0 : p[1] === q[1] ? 1 : 2
      const j = (i + 1) % 3
      const key = `${i}:${p[i]}`
      let line = lines.get(key)
      if (!line) lines.set(key, (line = []))
      line.push({ leaf: li, lo: Math.min(p[j], q[j]), hi: Math.max(p[j], q[j]) })
      // Weight i nought: the triangle's own edge opposite corner i, which
      // runs from corner i + 1 to i + 2 — along it, corner i + 2's weight.
      if (p[i] === 0) {
        const w = (i + 2) % 3
        boundary.push({ leaf: li, edge: (i + 1) % 3, lo: Math.min(p[w], q[w]), hi: Math.max(p[w], q[w]) })
      }
    }
  })
  for (const line of lines.values()) {
    line.sort((s, t) => s.lo - t.lo)
    for (let s = 0; s < line.length; s++) {
      for (let t = s + 1; t < line.length && line[t].lo < line[s].hi - EDGE_OVERLAP; t++) {
        const x = line[s]
        const y = line[t]
        if (leaves[x.leaf].label !== leaves[y.leaf].label) continue
        if (Math.min(x.hi, y.hi) - Math.max(x.lo, y.lo) > EDGE_OVERLAP) root[find(x.leaf)] = find(y.leaf)
      }
    }
  }
  const groupOf: number[] = []
  const groups: TriangleParts['groups'] = []
  const byRoot = new Map<number, number>()
  leaves.forEach((leaf, li) => {
    const r = find(li)
    let g = byRoot.get(r)
    if (g === undefined) {
      byRoot.set(r, (g = groups.length))
      groups.push({ label: leaf.label, edges: [] })
    }
    groupOf[li] = g
  })
  for (const s of boundary) groups[groupOf[s.leaf]].edges.push({ edge: s.edge, lo: s.lo, hi: s.hi })
  return { leaves, groupOf, groups }
}

/** The piece a place lies in, by its barycentric weights; the first piece
 *  should rounding put it in none. */
function leafAt(leaves: TriangleParts['leaves'], at: V3): number {
  if (leaves.length === 1) return 0
  const x = at[1]
  const y = at[2]
  for (let i = 0; i < leaves.length; i++) {
    const { a, b, c } = leaves[i]
    const d = (b[1] - a[1]) * (c[2] - a[2]) - (c[1] - a[1]) * (b[2] - a[2])
    if (d === 0) continue
    const u = ((x - a[1]) * (c[2] - a[2]) - (c[1] - a[1]) * (y - a[2])) / d
    const v = ((b[1] - a[1]) * (y - a[2]) - (x - a[1]) * (b[2] - a[2])) / d
    if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) return i
  }
  return 0
}

/** A stretch of edge e along the edge from its lower-numbered vertex, which
 *  both triangles on it read alike: `forward` when corner e is that vertex. */
function onEdge(span: EdgeSpan, forward: boolean): [number, number] {
  return forward ? [span.lo, span.hi] : [1 - span.hi, 1 - span.lo]
}

/** The pieces numbered in `leaves` — counted in walk's order — given
 *  `label`, and pieces left one label on all four sides joined again. */
function relabel(node: PaintNode, leaves: Set<number>, label: number, count: { next: number }): PaintNode {
  if (typeof node === 'number') return leaves.has(count.next++) ? label : node
  let changed = false
  const kids = node.map((kid) => {
    const after = relabel(kid, leaves, label, count)
    if (after !== kid) changed = true
    return after
  })
  if (!changed) return node
  const first = kids[0]
  return typeof first === 'number' && kids.every((k) => k === first) ? first : kids
}

/** The triangle across each edge of each triangle — edge e from corner e to
 *  e + 1 — or −1 where there is none. Where three or more triangles share an
 *  edge, only the first two found are joined across it. */
export function edgeNeighbours(indices: Uint32Array, vertices: number): Int32Array {
  const triangles = Math.floor(indices.length / 3)
  const out = new Int32Array(triangles * 3).fill(-1)
  // The triangles round each vertex, as one list cut by vertex: an edge's
  // other triangle is among the few round its first end.
  const start = new Uint32Array(vertices + 1)
  for (let i = 0; i < triangles * 3; i++) start[indices[i] + 1]++
  for (let v = 0; v < vertices; v++) start[v + 1] += start[v]
  const round = new Uint32Array(triangles * 3)
  const fill = start.slice(0, vertices)
  for (let i = 0; i < triangles * 3; i++) round[fill[indices[i]]++] = Math.floor(i / 3)
  for (let t = 0; t < triangles; t++) {
    for (let e = 0; e < 3; e++) {
      if (out[t * 3 + e] >= 0) continue
      const a = indices[t * 3 + e]
      const b = indices[t * 3 + ((e + 1) % 3)]
      for (let i = start[a]; i < start[a + 1]; i++) {
        const u = round[i]
        if (u === t) continue
        let f = -1
        for (let g = 0; g < 3; g++) {
          const p = indices[u * 3 + g]
          const q = indices[u * 3 + ((g + 1) % 3)]
          if ((p === a && q === b) || (p === b && q === a)) f = g
        }
        if (f < 0 || out[u * 3 + f] >= 0) continue
        out[t * 3 + e] = u
        out[u * 3 + f] = t
        break
      }
    }
  }
  return out
}

/** Each triangle's unit normal, three to a triangle. */
export function faceNormals(p: Float32Array, idx: Uint32Array): Float32Array {
  const triangles = Math.floor(idx.length / 3)
  const out = new Float32Array(triangles * 3)
  for (let tri = 0; tri < triangles; tri++) {
    const a = idx[tri * 3] * 3
    const b = idx[tri * 3 + 1] * 3
    const c = idx[tri * 3 + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    out[tri * 3] = nx / len
    out[tri * 3 + 1] = ny / len
    out[tri * 3 + 2] = nz / len
  }
  return out
}

function firstLabel(node: PaintNode): number {
  return typeof node === 'number' ? node : firstLabel(node[0] ?? 0)
}

function sameNode(a: PaintNode, b: PaintNode): boolean {
  if (typeof a === 'number' || typeof b === 'number') return a === b
  return a.length === b.length && a.every((k, i) => sameNode(k, b[i]))
}

function isPainted(node: PaintNode): boolean {
  return typeof node === 'number' ? node > 0 : node.some(isPainted)
}

function countPainted(node: PaintNode): number {
  return typeof node === 'number' ? (node > 0 ? 1 : 0) : node.reduce<number>((n, k) => n + countPainted(k), 0)
}

function dist2(p: V3, q: V3): number {
  const x = p[0] - q[0]
  const y = p[1] - q[1]
  const z = p[2] - q[2]
  return x * x + y * y + z * z
}

function longestEdge2(a: V3, b: V3, c: V3): number {
  return Math.max(dist2(a, b), dist2(b, c), dist2(c, a))
}

function facing(a: V3, b: V3, c: V3, n: V3): boolean {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz)
  if (len === 0) return false
  return (nx * n[0] + ny * n[1] + nz * n[2]) / len >= FACING
}

/** The squared distance from p to the nearest point of triangle abc: which
 *  of its seven regions — a corner, an edge, the inside — the nearest point
 *  lies in, read off the barycentric coordinates of p's projection. */
export function closestDist2(p: V3, a: V3, b: V3, c: V3): number {
  const ab: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const ac: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const ap: V3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]]
  const d1 = dot(ab, ap)
  const d2 = dot(ac, ap)
  if (d1 <= 0 && d2 <= 0) return dist2(p, a)
  const bp: V3 = [p[0] - b[0], p[1] - b[1], p[2] - b[2]]
  const d3 = dot(ab, bp)
  const d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return dist2(p, b)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const t = d1 / (d1 - d3)
    return dist2(p, [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]])
  }
  const cp: V3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]
  const d5 = dot(ab, cp)
  const d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return dist2(p, c)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const t = d2 / (d2 - d6)
    return dist2(p, [a[0] + t * ac[0], a[1] + t * ac[1], a[2] + t * ac[2]])
  }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const t = (d4 - d3) / (d4 - d3 + (d5 - d6))
    return dist2(p, [b[0] + t * (c[0] - b[0]), b[1] + t * (c[1] - b[1]), b[2] + t * (c[2] - b[2])])
  }
  const den = 1 / (va + vb + vc)
  const v = vb * den
  const w = vc * den
  return dist2(p, [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w])
}

const dot = (p: V3, q: V3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]

/**
 * The triangles by where they lie: a box of cells over the part, each
 * listing the triangles whose bounding box reaches into it, so that a dab
 * looks at the triangles near it and not at a million. The cells are sized
 * for a handful of triangles each on a scan; a flat part, whose box has no
 * depth to speak of, is held to 512 cells a side.
 */
export class TriangleGrid {
  private min: V3
  private cell: number
  private dims: V3
  private start: Uint32Array
  private items: Uint32Array
  private stamp: Uint32Array
  private visit = 0

  constructor(positions: Float32Array, indices: Uint32Array) {
    const triangles = Math.floor(indices.length / 3)
    const min: V3 = [Infinity, Infinity, Infinity]
    const max: V3 = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < indices.length; i++) {
      const v = indices[i] * 3
      for (let k = 0; k < 3; k++) {
        const x = positions[v + k]
        if (x < min[k]) min[k] = x
        if (x > max[k]) max[k] = x
      }
    }
    if (triangles === 0) {
      min.fill(0)
      max.fill(0)
    }
    const size: V3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
    const diag = Math.hypot(...size) || 1
    const volume = Math.max(size[0] * size[1] * size[2], 1e-9 * diag ** 3)
    const cell = Math.max(2 * Math.cbrt(volume / Math.max(1, triangles)), diag / 512)
    this.min = min
    this.cell = cell
    this.dims = size.map((s) => Math.min(512, Math.max(1, Math.ceil(s / cell)))) as V3
    const cells = this.dims[0] * this.dims[1] * this.dims[2]
    const count = new Uint32Array(cells + 1)
    const lo: V3 = [0, 0, 0]
    const hi: V3 = [0, 0, 0]
    const range = (tri: number) => {
      for (let k = 0; k < 3; k++) {
        const a = positions[indices[tri * 3] * 3 + k]
        const b = positions[indices[tri * 3 + 1] * 3 + k]
        const c = positions[indices[tri * 3 + 2] * 3 + k]
        lo[k] = this.cellOf(Math.min(a, b, c), k)
        hi[k] = this.cellOf(Math.max(a, b, c), k)
      }
    }
    for (let tri = 0; tri < triangles; tri++) {
      range(tri)
      for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) count[this.id(x, y, z) + 1]++
    }
    for (let i = 0; i < cells; i++) count[i + 1] += count[i]
    this.start = count
    this.items = new Uint32Array(count[cells])
    const fill = count.slice(0, cells)
    for (let tri = 0; tri < triangles; tri++) {
      range(tri)
      for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) this.items[fill[this.id(x, y, z)]++] = tri
    }
    this.stamp = new Uint32Array(triangles)
  }

  /** The triangles whose cells meet the box, each once. */
  query(lo: V3, hi: V3): number[] {
    const out: number[] = []
    if (++this.visit === 0xffffffff) {
      this.stamp.fill(0)
      this.visit = 1
    }
    const from = [0, 1, 2].map((k) => this.cellOf(lo[k], k))
    const to = [0, 1, 2].map((k) => this.cellOf(hi[k], k))
    for (let z = from[2]; z <= to[2]; z++)
      for (let y = from[1]; y <= to[1]; y++)
        for (let x = from[0]; x <= to[0]; x++) {
          const id = this.id(x, y, z)
          for (let i = this.start[id]; i < this.start[id + 1]; i++) {
            const tri = this.items[i]
            if (this.stamp[tri] === this.visit) continue
            this.stamp[tri] = this.visit
            out.push(tri)
          }
        }
    return out
  }

  private cellOf(x: number, k: number): number {
    return Math.min(this.dims[k] - 1, Math.max(0, Math.floor((x - this.min[k]) / this.cell)))
  }

  private id(x: number, y: number, z: number): number {
    return (z * this.dims[1] + y) * this.dims[0] + x
  }
}

/** The triangles every corner of which is marked — exactly those the app's
 *  marking shows — of a mesh of `vertices` vertices. */
export function markedTriangles(indices: Uint32Array, marked: ArrayLike<number>, vertices: number): number[] {
  const on = new Uint8Array(vertices)
  for (let i = 0; i < marked.length; i++) if (marked[i] < vertices) on[marked[i]] = 1
  const out: number[] = []
  for (let t = 0; t * 3 + 2 < indices.length; t++) if (on[indices[t * 3]] && on[indices[t * 3 + 1]] && on[indices[t * 3 + 2]]) out.push(t)
  return out
}

/** Each vertex's normal: its triangles' normals summed, each weighted by its
 *  area — the cross product's length. */
export function vertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const out = new Float32Array(positions.length)
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const v of [a, b, c]) {
      out[v] += nx
      out[v + 1] += ny
      out[v + 2] += nz
    }
  }
  for (let v = 0; v < out.length; v += 3) {
    const len = Math.hypot(out[v], out[v + 1], out[v + 2])
    if (len > 0) {
      out[v] /= len
      out[v + 1] /= len
      out[v + 2] /= len
    }
  }
  return out
}

/** Where a corner's normal stops being the vertex's and is the triangle's
 *  own: past 30° between them the corner sits on a sharp edge — the angle
 *  the app's Sharp edges and Smooth take — and a box's face is shaded flat
 *  rather than bent towards its neighbours. */
const CREASE_COS = Math.cos((30 * Math.PI) / 180)

/** The painted pieces of a run of triangles, ready to draw: three corners
 *  each, every corner's place, normal and label. */
export interface PaintedPieces {
  positions: Float32Array
  normals: Float32Array
  labels: Uint8Array
}

export function buildPieces(paint: TrianglePaint, normals: Float32Array, from: number, to: number): PaintedPieces {
  const n = paint.countPieces(from, to)
  const positions = new Float32Array(n * 9)
  const out = new Float32Array(n * 9)
  const labels = new Uint8Array(n * 3)
  const p = paint.vertexPositions()
  const idx = paint.indices
  const cp = new Float32Array(9)
  const cn = new Float32Array(9)
  let w = 0
  for (let tri = from; tri < to; tri++) {
    const node = paint.node(tri)
    if (node === 0) continue
    // The triangle's corners and their normals: the vertex's, or the
    // triangle's own across a sharp edge.
    const ux = p[idx[tri * 3 + 1] * 3] - p[idx[tri * 3] * 3]
    const uy = p[idx[tri * 3 + 1] * 3 + 1] - p[idx[tri * 3] * 3 + 1]
    const uz = p[idx[tri * 3 + 1] * 3 + 2] - p[idx[tri * 3] * 3 + 2]
    const vx = p[idx[tri * 3 + 2] * 3] - p[idx[tri * 3] * 3]
    const vy = p[idx[tri * 3 + 2] * 3 + 1] - p[idx[tri * 3] * 3 + 1]
    const vz = p[idx[tri * 3 + 2] * 3 + 2] - p[idx[tri * 3] * 3 + 2]
    let fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx
    const fl = Math.hypot(fx, fy, fz) || 1
    fx /= fl
    fy /= fl
    fz /= fl
    for (let k = 0; k < 3; k++) {
      const v = idx[tri * 3 + k] * 3
      cp[k * 3] = p[v]
      cp[k * 3 + 1] = p[v + 1]
      cp[k * 3 + 2] = p[v + 2]
      const smooth = normals[v] * fx + normals[v + 1] * fy + normals[v + 2] * fz >= CREASE_COS
      cn[k * 3] = smooth ? normals[v] : fx
      cn[k * 3 + 1] = smooth ? normals[v + 1] : fy
      cn[k * 3 + 2] = smooth ? normals[v + 2] : fz
    }
    paint.forEachPiece(tri, (a, b, c, label) => {
      for (const bary of [a, b, c]) {
        let nx = 0, ny = 0, nz = 0
        for (let k = 0; k < 3; k++) {
          nx += bary[k] * cn[k * 3]
          ny += bary[k] * cn[k * 3 + 1]
          nz += bary[k] * cn[k * 3 + 2]
        }
        positions[w * 3] = bary[0] * cp[0] + bary[1] * cp[3] + bary[2] * cp[6]
        positions[w * 3 + 1] = bary[0] * cp[1] + bary[1] * cp[4] + bary[2] * cp[7]
        positions[w * 3 + 2] = bary[0] * cp[2] + bary[1] * cp[5] + bary[2] * cp[8]
        const nl = Math.hypot(nx, ny, nz) || 1
        out[w * 3] = nx / nl
        out[w * 3 + 1] = ny / nl
        out[w * 3 + 2] = nz / nl
        labels[w] = label
        w++
      }
    })
  }
  return { positions, normals: out, labels }
}
