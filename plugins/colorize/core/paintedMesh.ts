// SPDX-License-Identifier: AGPL-3.0-only
// The painted scan as a mesh of its own, for a file: every piece the brush
// cut a triangle into made a real triangle, with a colour each, and the mesh
// still closed wherever the scan was.
//
// Pieces of different sizes meet with a corner of the small ones partway
// along an edge of the big one — across the edge between two of the scan's
// triangles, or inside one, a quarter halved beside one that was not. Drawn,
// that leaves a hairline; written to a file a slicer reads, it is a crack in
// the part. So every corner that lies on a piece's edge is put into that
// piece, which is then cut into triangles that each use it.
//
// That is exact, because the halving is: a corner's barycentric weights are
// whole numbers of 1/2^MAX_DEPTH, the edges of every piece lie along lines
// where one weight stands still, and a corner on the edge between two of the
// scan's triangles is told by the edge's two vertices and how far along it
// lies — the same number from either side.

import { MAX_DEPTH, type PaintNode, type TrianglePaint } from '../../../src/paint/trianglePaint'

/** A whole triangle, in 1/ONE parts of each corner's weight. */
const ONE = 1 << MAX_DEPTH

type W = [number, number, number]

export interface PaintedMesh {
  /** xyz per vertex: the scan's own vertices first, in their order, then
   *  the corners of pieces. */
  positions: Float32Array
  indices: Uint32Array
  /** Each triangle's label: 0 for bare, k for the palette's k-th colour. */
  labels: Uint8Array
}

interface Leaf {
  a: W
  b: W
  c: W
  label: number
}

function leavesOf(node: PaintNode): Leaf[] {
  const out: Leaf[] = []
  const mid = (p: W, q: W): W => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]
  const go = (n: PaintNode, a: W, b: W, c: W) => {
    if (typeof n === 'number') {
      out.push({ a, b, c, label: n })
      return
    }
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
    // As trianglePaint's quarters: corners a, b, c, then the middle.
    go(n[0], a, ab, ca)
    go(n[1], ab, b, bc)
    go(n[2], ca, bc, c)
    go(n[3], ab, bc, ca)
  }
  go(node, [ONE, 0, 0], [0, ONE, 0], [0, 0, ONE])
  return out
}

/** The painted scan as triangles: `positions` the scan's vertices as they
 *  stand, in the paint's numbering. */
export function paintedMesh(paint: TrianglePaint, positions: Float32Array): PaintedMesh {
  const idx = paint.indices
  const vertices = positions.length / 3
  const edgeKey = (a: number, b: number) => Math.min(a, b) * vertices + Math.max(a, b)
  /** How far along the edge from corner e to corner e + 1 a place lies,
   *  counted from the edge's lower-numbered vertex — the same from either
   *  triangle. */
  const along = (t: number, e: number, w: W) => (idx[t * 3 + ((e + 1) % 3)] > idx[t * 3 + e] ? w[(e + 1) % 3] : w[e])

  // The corners pieces put partway along each of the scan's edges.
  const onEdges = new Map<number, Set<number>>()
  const leaves = new Map<number, Leaf[]>()
  for (let t = 0; t < paint.triangles; t++) {
    const node = paint.node(t)
    if (typeof node === 'number') continue
    const list = leavesOf(node)
    leaves.set(t, list)
    for (const leaf of list) {
      for (const w of [leaf.a, leaf.b, leaf.c]) {
        for (let e = 0; e < 3; e++) {
          if (w[(e + 2) % 3] !== 0) continue
          const s = along(t, e, w)
          if (s === 0 || s === ONE) continue
          const key = edgeKey(idx[t * 3 + e], idx[t * 3 + ((e + 1) % 3)])
          let set = onEdges.get(key)
          if (!set) onEdges.set(key, (set = new Set()))
          set.add(s)
        }
      }
    }
  }

  const extra: number[] = []
  const extraIds = new Map<string, number>()
  const outIdx: number[] = []
  const outLabels: number[] = []
  const at = (t: number, w: W) => {
    const p = positions
    const out = [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      const v = idx[t * 3 + i] * 3
      for (let k = 0; k < 3; k++) out[k] += (p[v + k] * w[i]) / ONE
    }
    return out
  }
  const addExtra = (key: string, xyz: number[]) => {
    let id = extraIds.get(key)
    if (id === undefined) {
      id = vertices + extra.length / 3
      extra.push(xyz[0], xyz[1], xyz[2])
      extraIds.set(key, id)
    }
    return id
  }
  /** The vertex at a place on triangle t. */
  const vertex = (t: number, w: W): number => {
    for (let i = 0; i < 3; i++) if (w[i] === ONE) return idx[t * 3 + i]
    for (let e = 0; e < 3; e++) {
      if (w[(e + 2) % 3] !== 0) continue
      return addExtra(`e${edgeKey(idx[t * 3 + e], idx[t * 3 + ((e + 1) % 3)])}:${along(t, e, w)}`, at(t, w))
    }
    return addExtra(`t${t}:${w[0]}:${w[1]}`, at(t, w))
  }

  for (let t = 0; t < paint.triangles; t++) {
    const own = leaves.get(t)
    const edgeSets = [0, 1, 2].map((e) => onEdges.get(edgeKey(idx[t * 3 + e], idx[t * 3 + ((e + 1) % 3)])))
    if (!own && !edgeSets.some((s) => s && s.size > 0)) {
      outIdx.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2])
      outLabels.push(paint.node(t) as number)
      continue
    }
    const list = own ?? [{ a: [ONE, 0, 0], b: [0, ONE, 0], c: [0, 0, ONE], label: paint.node(t) as number } as Leaf]
    // Every corner on the triangle, by the line it lies on: a weight held at
    // a value, the line's places told by the next weight round.
    const lines = new Map<number, number[]>()
    const put = (w: W) => {
      for (let ax = 0; ax < 3; ax++) {
        const key = ax * (ONE + 1) + w[ax]
        let line = lines.get(key)
        if (!line) lines.set(key, (line = []))
        line.push(w[(ax + 1) % 3])
      }
    }
    for (const leaf of list) {
      put(leaf.a)
      put(leaf.b)
      put(leaf.c)
    }
    edgeSets.forEach((set, e) => {
      if (!set) return
      const forward = idx[t * 3 + ((e + 1) % 3)] > idx[t * 3 + e]
      for (const s of set) {
        const w: W = [0, 0, 0]
        w[(e + 1) % 3] = forward ? s : ONE - s
        w[e] = ONE - w[(e + 1) % 3]
        put(w)
      }
    })
    for (const line of lines.values()) {
      line.sort((x, y) => x - y)
      let n = 0
      for (let i = 0; i < line.length; i++) if (i === 0 || line[i] !== line[n - 1]) line[n++] = line[i]
      line.length = n
    }
    /** The corners strictly inside a piece's edge from p to q, in order. */
    const between = (p: W, q: W): W[] => {
      let ax = 0
      while (ax < 3 && p[ax] !== q[ax]) ax++
      if (ax === 3) return []
      const line = lines.get(ax * (ONE + 1) + p[ax])!
      const next = (ax + 1) % 3
      const lo = Math.min(p[next], q[next]), hi = Math.max(p[next], q[next])
      const out: W[] = []
      for (const v of line) {
        if (v <= lo || v >= hi) continue
        const w: W = [0, 0, 0]
        w[ax] = p[ax]
        w[next] = v
        w[(ax + 2) % 3] = ONE - p[ax] - v
        out.push(w)
      }
      if (p[next] > q[next]) out.reverse()
      return out
    }
    for (const leaf of list) {
      const corners = [leaf.a, leaf.b, leaf.c]
      const sides = [0, 1, 2].map((i) => between(corners[i], corners[(i + 1) % 3]))
      const busy = sides.filter((s) => s.length > 0).length
      const emit = (a: number, b: number, c: number) => {
        outIdx.push(a, b, c)
        outLabels.push(leaf.label)
      }
      if (busy === 0) {
        emit(vertex(t, leaf.a), vertex(t, leaf.b), vertex(t, leaf.c))
      } else if (busy === 1) {
        // Corners along one side only: a fan from the corner across from it.
        const i = sides.findIndex((s) => s.length > 0)
        const run = [corners[i], ...sides[i], corners[(i + 1) % 3]].map((w) => vertex(t, w))
        const apex = vertex(t, corners[(i + 2) % 3])
        for (let k = 0; k + 1 < run.length; k++) emit(apex, run[k], run[k + 1])
      } else {
        // Corners along more than one side: a fan from the piece's middle,
        // which none of them lines up with.
        const ring: number[] = []
        for (let i = 0; i < 3; i++) ring.push(vertex(t, corners[i]), ...sides[i].map((w) => vertex(t, w)))
        const middle = addExtra(`m${t}:${leaf.a.join(',')}:${leaf.b.join(',')}`, at(t, [
          (leaf.a[0] + leaf.b[0] + leaf.c[0]) / 3,
          (leaf.a[1] + leaf.b[1] + leaf.c[1]) / 3,
          (leaf.a[2] + leaf.b[2] + leaf.c[2]) / 3,
        ]))
        for (let k = 0; k < ring.length; k++) emit(middle, ring[k], ring[(k + 1) % ring.length])
      }
    }
  }

  const out = new Float32Array(positions.length + extra.length)
  out.set(positions)
  out.set(extra, positions.length)
  return { positions: out, indices: Uint32Array.from(outIdx), labels: Uint8Array.from(outLabels) }
}
