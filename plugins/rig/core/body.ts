// SPDX-License-Identifier: AGPL-3.0-only
// The model as a body rather than a surface: its box filled with small cells,
// those the surface passes through and those the air outside cannot get to.
// What the skeleton is measured and suggested in. A model with holes in its
// surface fills up with air, and is its surface alone.

import type { Vec3 } from '../../../src/core/types'

/** At most this many cells along a side, for a model that is long and thin. */
const MOST_ALONG = 512

export const BODY = 1
export const AIR = 2

export interface Body {
  /** The grid's corner, and the size of a cell. */
  lo: Vec3
  h: number
  nx: number
  ny: number
  nz: number
  /** BODY where the surface passes, AIR where the air gets to, 0 inside. The
   *  outermost layer is AIR, so that no neighbour is ever off the grid. */
  kind: Uint8Array
}

/** The body in about `cells` cells; `also` are points it must take in. */
export function fillBody(positions: Float32Array, indices: Uint32Array, cells: number, also: readonly Vec3[] = []): Body {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  const take = (x: number, k: number) => {
    if (x < lo[k]) lo[k] = x
    if (x > hi[k]) hi[k] = x
  }
  for (let i = 0; i < positions.length; i++) take(positions[i], i % 3)
  for (const p of also) for (let k = 0; k < 3; k++) take(p[k], k)
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6)
  const size = [0, 1, 2].map((k) => Math.max(hi[k] - lo[k], span / 50))
  const h = Math.max(Math.cbrt((size[0] * size[1] * size[2]) / cells), span / MOST_ALONG)
  // A margin of two cells all round, so that air goes everywhere outside.
  for (let k = 0; k < 3; k++) lo[k] -= 2 * h
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 3, ny = Math.ceil((hi[1] - lo[1]) / h) + 3, nz = Math.ceil((hi[2] - lo[2]) / h) + 3
  const nxy = nx * ny
  const cellAt = (x: number, y: number, z: number) => Math.floor((x - lo[0]) / h) + nx * Math.floor((y - lo[1]) / h) + nxy * Math.floor((z - lo[2]) / h)

  const kind = new Uint8Array(nxy * nz)
  // The surface, by points no more than half a cell apart.
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2]
    const ux = positions[b] - ax, uy = positions[b + 1] - ay, uz = positions[b + 2] - az
    const vx = positions[c] - ax, vy = positions[c + 1] - ay, vz = positions[c + 2] - az
    const edge = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz))
    const m = Math.max(1, Math.ceil((2 * edge) / h))
    for (let i = 0; i <= m; i++) {
      for (let j = 0; j <= m - i; j++) kind[cellAt(ax + (ux * i + vx * j) / m, ay + (uy * i + vy * j) / m, az + (uz * i + vz * j) / m)] = BODY
    }
  }
  // The air, from the outside in, over the cells' faces. The outermost layer
  // is a wall the air is not let into, so nothing steps off the grid.
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) kind[x + nx * y + nxy * z] = AIR
  const start = 1 + nx + nxy
  const stack = new Int32Array(kind.length)
  let top = 0
  kind[start] = AIR
  stack[top++] = start
  while (top > 0) {
    const c = stack[--top]
    for (const d of [1, -1, nx, -nx, nxy, -nxy]) {
      if (kind[c + d] !== 0) continue
      kind[c + d] = AIR
      stack[top++] = c + d
    }
  }
  return { lo, h, nx, ny, nz, kind }
}

/** The 26 ways from a cell to the next: how far on in the grid, and the step
 *  along each axis. */
export function waysOf({ nx, ny }: Body): { on: number; step: Vec3; long: number }[] {
  const ways: { on: number; step: Vec3; long: number }[] = []
  for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (x || y || z) ways.push({ on: x + nx * y + nx * ny * z, step: [x, y, z], long: Math.hypot(x, y, z) })
  return ways
}
