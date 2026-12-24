// SPDX-License-Identifier: AGPL-3.0-only
// A coloured 3MF's colours put back on the scan it opens as: each triangle of
// the file found on the scan by where its middle lies, and given its colour.
//
// Opening a file may weld its vertices, number its triangles anew and move
// it to the origin, so neither the order of the triangles nor their place
// can be trusted. Their shape can: each middle is taken from the corner of
// its mesh's bounds, and the scan's triangle with the same middle, to a
// hair of the part's size, is the file's. The triangle of the same number is
// tried first: most files open in their own order, and a million triangles
// need not then be sorted by place.

/** Middles this close, as a share of the part's diagonal, are the same. */
const SAME = 1e-6

function bounds(positions: Float32Array): { lo: [number, number, number]; size: number } {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], positions[i + k])
      hi[k] = Math.max(hi[k], positions[i + k])
    }
  return { lo, size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1 }
}

/** Each triangle's middle, from its mesh's corner, in cells of `cell`. */
function middles(positions: Float32Array, indices: Uint32Array, lo: number[], cell: number): Float64Array {
  const n = Math.floor(indices.length / 3)
  const out = new Float64Array(n * 3)
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const s = positions[indices[t * 3] * 3 + k] + positions[indices[t * 3 + 1] * 3 + k] + positions[indices[t * 3 + 2] * 3 + k]
      out[t * 3 + k] = (s / 3 - lo[k]) / cell
    }
  return out
}

/** The file's colours on the scan's triangles: each scan triangle's colour
 *  (0xRRGGBB, −1 for none), and how many of the file's coloured triangles
 *  were found on it. */
export function matchColours(
  file: { positions: Float32Array; indices: Uint32Array; colours: Int32Array },
  scanPositions: Float32Array,
  scanIndices: Uint32Array,
): { colours: Int32Array; found: number; coloured: number } {
  const fileBox = bounds(file.positions)
  const scanBox = bounds(scanPositions)
  // Cells twice the tolerance, a middle looked for in its cell and those
  // round it: one near a cell's edge is found from either side.
  const cell = 2 * SAME * fileBox.size
  const fm = middles(file.positions, file.indices, fileBox.lo, cell)
  const sm = middles(scanPositions, scanIndices, scanBox.lo, cell)
  const near = (f: number, t: number) => (sm[t * 3] - fm[f * 3]) ** 2 + (sm[t * 3 + 1] - fm[f * 3 + 1]) ** 2 + (sm[t * 3 + 2] - fm[f * 3 + 2]) ** 2
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`
  const scanCount = Math.floor(scanIndices.length / 3)
  let cells: Map<string, number[]> | null = null
  const byCell = () => {
    if (cells) return cells
    cells = new Map()
    for (let t = 0; t < scanCount; t++) {
      const k = key(Math.floor(sm[t * 3]), Math.floor(sm[t * 3 + 1]), Math.floor(sm[t * 3 + 2]))
      const list = cells.get(k)
      if (list) list.push(t)
      else cells.set(k, [t])
    }
    return cells
  }
  const colours = new Int32Array(scanCount).fill(-1)
  let found = 0, coloured = 0
  const fileCount = Math.floor(file.indices.length / 3)
  for (let f = 0; f < fileCount; f++) {
    const c = file.colours[f]
    if (c < 0) continue
    coloured++
    if (f < scanCount && near(f, f) <= 0.25) {
      colours[f] = c
      found++
      continue
    }
    const x = fm[f * 3], y = fm[f * 3 + 1], z = fm[f * 3 + 2]
    let best = -1, bestD = 0.25 // half a cell, squared: the tolerance
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          for (const t of byCell().get(key(Math.floor(x) + dx, Math.floor(y) + dy, Math.floor(z) + dz)) ?? []) {
            const d = near(f, t)
            if (d <= bestD) [best, bestD] = [t, d]
          }
        }
    if (best >= 0) {
      colours[best] = c
      found++
    }
  }
  return { colours, found, coloured }
}
