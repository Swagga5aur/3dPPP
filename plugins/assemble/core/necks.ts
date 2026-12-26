// SPDX-License-Identifier: AGPL-3.0-only
// Where the two sides of a ring still hold together past it: the surface runs
// on from one to the other over a bridge — a leg grown onto the hem round it
// — or through a tunnel. Of all the ways to part the surface there, along
// the mesh's edges, the one with the least length of edge is the narrowest
// place of each: a smallest cut, found as the largest flow over the surface
// from the triangles on one side of the ring to those on the other, an edge
// letting through as much as it is long (Dinic's algorithm).

import { edgeNeighbours } from '../../../src/paint/trianglePaint'

/** How long the necks may be together, as a share of the ring's length. As
 *  long as the ring itself they are no necks: the parts are joined there, as
 *  the arms of a loop are. */
const NARROW = 0.75
/** The flow is counted in whole numbers, this many to the ring's length. */
const UNITS = 1e5

export interface Necks {
  /** Each a closed way round a neck, along the mesh's edges. */
  loops: number[][]
  /** Each triangle's side with the necks cut: 1 the one that walks the ring's
   *  edges forward, −1 the other, 0 a shell the ring does not touch. */
  side: Int8Array
}

/** The necks past `ring`, or null when they are too wide to be any. */
export function necksPast(positions: Float32Array, indices: Uint32Array, ring: readonly number[]): Necks | null {
  const n = indices.length / 3
  const nb = edgeNeighbours(indices, positions.length / 3)
  const apart = (a: number, b: number) => Math.hypot(positions[b * 3] - positions[a * 3], positions[b * 3 + 1] - positions[a * 3 + 1], positions[b * 3 + 2] - positions[a * 3 + 2])
  const next = new Map<number, number>()
  let length = 0
  ring.forEach((v, i) => {
    const w = ring[(i + 1) % ring.length]
    next.set(v, w)
    length += apart(v, w)
  })

  // What each edge still lets through from each of its triangles, and the
  // same edge seen from the other one. Nothing passes the ring.
  const room = new Int32Array(n * 3)
  const back = new Int32Array(n * 3).fill(-1)
  const start = new Int8Array(n)
  for (let t = 0; t < n; t++) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t * 3 + e], b = indices[t * 3 + ((e + 1) % 3)]
      if (next.get(a) === b) start[t] = 1
      else if (next.get(b) === a) start[t] = -1
      else {
        const u = nb[t * 3 + e]
        if (u < 0) continue
        for (let f = 0; f < 3; f++) if (indices[u * 3 + f] === b && indices[u * 3 + ((f + 1) % 3)] === a) back[t * 3 + e] = u * 3 + f
        if (back[t * 3 + e] >= 0) room[t * 3 + e] = Math.max(1, Math.round((apart(a, b) / length) * UNITS))
      }
    }
  }
  const sources: number[] = []
  for (let t = 0; t < n; t++) if (start[t] === 1) sources.push(t)

  const level = new Int32Array(n)
  const at = new Uint8Array(n)
  const queue = new Int32Array(n)
  /** How many steps each triangle is from the ring's one side, over edges
   *  with room left; whether the other side is reached. */
  const reach = (): boolean => {
    level.fill(-1)
    let tail = 0
    for (const s of sources) {
      level[s] = 0
      queue[tail++] = s
    }
    let found = false
    for (let head = 0; head < tail; head++) {
      const t = queue[head]
      if (start[t] === -1) {
        found = true
        continue
      }
      for (let e = 0; e < 3; e++) {
        if (room[t * 3 + e] === 0) continue
        const u = nb[t * 3 + e]
        if (level[u] >= 0) continue
        level[u] = level[t] + 1
        queue[tail++] = u
      }
    }
    return found
  }

  let flow = 0
  while (reach()) {
    at.fill(0)
    for (const s of sources) {
      const path: number[] = []
      let t = s
      for (;;) {
        if (start[t] === -1) {
          let least = Infinity
          for (const h of path) least = Math.min(least, room[h])
          flow += least
          if (flow > NARROW * UNITS) return null
          let full = -1
          path.forEach((h, i) => {
            room[h] -= least
            room[back[h]] += least
            if (room[h] === 0 && full < 0) full = i
          })
          // On from where it first ran full.
          t = Math.floor(path[full] / 3)
          path.length = full
          continue
        }
        const h = t * 3 + at[t]
        if (at[t] < 3) {
          if (room[h] > 0 && level[nb[h]] === level[t] + 1) {
            path.push(h)
            t = nb[h]
          } else at[t]++
          continue
        }
        const from = path.pop()
        if (from === undefined) break
        t = Math.floor(from / 3)
        at[t]++
      }
    }
  }

  // What is still reached is the one side; the rest of what hangs together
  // with it, the other.
  const side = new Int8Array(n)
  let tail = 0
  for (let t = 0; t < n; t++) {
    if (level[t] >= 0) side[t] = 1
    else if (start[t] === -1) side[t] = -1
    if (side[t] !== 0) queue[tail++] = t
  }
  for (let head = 0; head < tail; head++) {
    for (let e = 0; e < 3; e++) {
      const u = nb[queue[head] * 3 + e]
      if (u < 0 || side[u] !== 0) continue
      side[u] = -1
      queue[tail++] = u
    }
  }

  // The edges between the two, joined end to end; a way that comes back to
  // a place it has been closes a loop there.
  const on = new Map<number, number[]>()
  for (let t = 0; t < n; t++) {
    if (side[t] !== 1) continue
    for (let e = 0; e < 3; e++) {
      if (back[t * 3 + e] < 0 || side[nb[t * 3 + e]] !== -1) continue
      const a = indices[t * 3 + e]
      const list = on.get(a)
      if (list) list.push(indices[t * 3 + ((e + 1) % 3)])
      else on.set(a, [indices[t * 3 + ((e + 1) % 3)]])
    }
  }
  const loops: number[][] = []
  for (const first of on.keys()) {
    const way = [first]
    const place = new Map([[first, 0]])
    for (;;) {
      const v = on.get(way[way.length - 1])?.pop()
      if (v === undefined) break
      const seen = place.get(v)
      if (seen === undefined) {
        place.set(v, way.length)
        way.push(v)
        continue
      }
      const loop = way.splice(seen)
      for (const w of loop) place.delete(w)
      if (loop.length >= 3) loops.push(loop)
      way.push(v)
      place.set(v, seen)
    }
  }
  return { loops, side }
}
