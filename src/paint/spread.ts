// SPDX-License-Identifier: AGPL-3.0-only
// The bare surface given the colour of the nearest painted surface, near as
// measured across the surface: the back of a figure painted from a picture
// of its front takes the shirt's colour behind the shirt, the trousers'
// behind the trousers.
//
// Every painted triangle is a source at distance 0. The colour spreads out
// from them all at once across shared edges, nearest first (Dijkstra's
// order, a step being the distance between two triangles' middles), so each
// bare triangle takes the colour of the source it is fewest steps of surface
// from — a Voronoi split of the bare surface between the colours around it.
// The colour spreads only through bare surface, never across painted.
//
// A triangle already cut — painted in part, bare in part, as the edge of
// what a picture reached cuts it — gives its bare pieces the colour that
// covers most of it.

import { edgeNeighbours, type PaintNode, type TrianglePaint } from './trianglePaint'

/** The colour covering most of a triangle, bare left out; 0 for none. */
function mainLabel(node: PaintNode): number {
  if (typeof node === 'number') return node
  const area = new Map<number, number>()
  const walk = (n: PaintNode, share: number) => {
    if (typeof n === 'number') {
      if (n !== 0) area.set(n, (area.get(n) ?? 0) + share)
      return
    }
    for (const k of n) walk(k, share / 4)
  }
  walk(node, 1)
  let best = 0, most = 0
  for (const [label, a] of area) if (a > most) [best, most] = [label, a]
  return best
}

function hasBare(node: PaintNode): boolean {
  return typeof node === 'number' ? node === 0 : node.some(hasBare)
}

function fillBare(node: PaintNode, label: number): PaintNode {
  return typeof node === 'number' ? (node === 0 ? label : node) : (node.map((k) => fillBare(k, label)) as PaintNode)
}

/** A binary heap of triangles by distance, an entry pushed again rather than
 *  moved when a shorter way is found and passed over when it comes up stale. */
export class Queue {
  private dist = new Float64Array(64)
  private tri = new Int32Array(64)
  size = 0
  push(d: number, t: number): void {
    if (this.size === this.dist.length) {
      const dist = new Float64Array(this.size * 2), tri = new Int32Array(this.size * 2)
      dist.set(this.dist)
      tri.set(this.tri)
      this.dist = dist
      this.tri = tri
    }
    let i = this.size++
    while (i > 0) {
      const up = (i - 1) >> 1
      if (this.dist[up] <= d) break
      this.dist[i] = this.dist[up]
      this.tri[i] = this.tri[up]
      i = up
    }
    this.dist[i] = d
    this.tri[i] = t
  }
  /** The nearest, taken off: its triangle; its distance in `top`. */
  top = 0
  pop(): number {
    const t = this.tri[0]
    this.top = this.dist[0]
    const d = this.dist[--this.size], x = this.tri[this.size]
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= this.size) break
      if (c + 1 < this.size && this.dist[c + 1] < this.dist[c]) c++
      if (this.dist[c] >= d) break
      this.dist[i] = this.dist[c]
      this.tri[i] = this.tri[c]
      i = c
    }
    this.dist[i] = d
    this.tri[i] = x
    return t
  }
}

/** Give the bare surface the colour of the nearest painted surface — only
 *  the triangles in `only`, if given. Bare surface no colour can reach (a
 *  piece of the model painted nowhere) stays bare. Returns the triangles
 *  whose colours changed. */
export function spreadColours(paint: TrianglePaint, only: Uint8Array | null = null): number[] {
  const n = paint.triangles
  const pos = paint.vertexPositions()
  const idx = paint.indices
  const middle = new Float32Array(n * 3)
  for (let t = 0; t < n; t++)
    for (let c = 0; c < 3; c++) {
      const v = idx[t * 3 + c] * 3
      middle[t * 3] += pos[v] / 3
      middle[t * 3 + 1] += pos[v + 1] / 3
      middle[t * 3 + 2] += pos[v + 2] / 3
    }
  const step = (a: number, b: number) =>
    Math.hypot(middle[a * 3] - middle[b * 3], middle[a * 3 + 1] - middle[b * 3 + 1], middle[a * 3 + 2] - middle[b * 3 + 2])
  const neighbours = edgeNeighbours(idx, pos.length / 3)
  const dist = new Float64Array(n).fill(Infinity)
  const label = new Int32Array(n)
  const queue = new Queue()
  const open = (t: number) => only === null || only[t] === 1
  const changed: number[] = []
  for (let t = 0; t < n; t++) {
    const node = paint.node(t)
    const main = mainLabel(node)
    if (main === 0) continue
    dist[t] = 0
    label[t] = main
    queue.push(0, t)
    // A triangle painted in part: its bare pieces take its main colour.
    if (typeof node !== 'number' && open(t) && hasBare(node) && paint.setNode(t, fillBare(node, main))) changed.push(t)
  }
  while (queue.size > 0) {
    const t = queue.pop()
    if (queue.top > dist[t]) continue
    for (let e = 0; e < 3; e++) {
      const u = neighbours[t * 3 + e]
      if (u < 0 || dist[u] === 0 || !open(u) || paint.node(u) !== 0) continue
      const d = dist[t] + step(t, u)
      if (d >= dist[u]) continue
      dist[u] = d
      label[u] = label[t]
      queue.push(d, u)
    }
  }
  const byLabel = new Map<number, number[]>()
  for (let t = 0; t < n; t++) {
    if (dist[t] === 0 || dist[t] === Infinity) continue
    let list = byLabel.get(label[t])
    if (!list) byLabel.set(label[t], (list = []))
    list.push(t)
  }
  // One by one: a large fill can be more triangles than a call takes
  // arguments.
  for (const [l, tris] of byLabel) for (const t of paint.setTriangles(tris, l)) changed.push(t)
  return changed
}
