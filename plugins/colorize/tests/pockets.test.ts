// SPDX-License-Identifier: AGPL-3.0-only
// Pockets a part closes round, folded in; a coloured 3MF's colours found
// again on the scan it opens as; and the OBJ written a colour per vertex.
import { describe, expect, it } from 'vitest'
import { SeamField } from '../../../src/paint/seams'
import { plateMesh } from '../core/imagePlate'
import { matchColours } from '../core/importColours'
import { buildColourObj } from '../core/colourObj'

/** A 10 × 10 plate, 2 thick: its top's triangles, and those of the 2 × 2
 *  cells in the middle of it. */
function plate() {
  const { positions, indices } = plateMesh(10, 10, 10, 10, 2)
  const n = indices.length / 3
  const middle = (t: number, k: number) => [0, 1, 2].reduce((s, c) => s + positions[indices[t * 3 + c] * 3 + k], 0) / 3
  const top: number[] = [], hole: number[] = []
  for (let t = 0; t < n; t++) {
    if ([0, 1, 2].some((c) => positions[indices[t * 3 + c] * 3 + 2] < 1.9)) continue
    if (Math.abs(middle(t, 0) - 5) < 1 && Math.abs(middle(t, 1) - 5) < 1) hole.push(t)
    else top.push(t)
  }
  return { field: new SeamField(positions, indices), positions, indices, n, top, hole }
}

describe('pockets', () => {
  it('finds a stretch the part closes round, and not the rest of the model', () => {
    const { field, top, hole } = plate()
    const pockets = field.pockets(top, 20)
    expect(pockets).toHaveLength(1)
    expect([...pockets[0]].sort((a, b) => a - b)).toEqual([...hole].sort((a, b) => a - b))
    // Smaller than the pocket: none.
    expect(field.pockets(top, hole.length - 1)).toHaveLength(0)
  })

  it('folds a small part closed round by one other into it, and keeps a large one apart', () => {
    const { field, n, top, hole } = plate()
    const of = new Int32Array(n).fill(2)
    for (const t of top) of[t] = 0
    for (const t of hole) of[t] = 1
    const folded = field.collapsePockets({ of, count: 3 }, 0.1)
    expect(folded.count).toBe(2)
    expect(folded.of[hole[0]]).toBe(folded.of[top[0]])
    // The underside touches only the top too, but is larger than its share.
    expect(folded.of.filter((p) => p !== folded.of[top[0]]).length).toBe(n - top.length - hole.length)
  })
})

describe('a coloured 3MF opened again', () => {
  it('finds each triangle’s colour on the scan, renumbered and moved', () => {
    const { positions, indices, n } = plate()
    const colours = Int32Array.from({ length: n }, (_, t) => (t % 3 === 0 ? 0xff0000 : t % 3 === 1 ? 0x00ff00 : -1))
    // The scan: its triangles in reverse order, the part moved.
    const order = Array.from({ length: n }, (_, t) => n - 1 - t)
    const scanIdx = new Uint32Array(n * 3)
    order.forEach((t, i) => scanIdx.set(indices.subarray(t * 3, t * 3 + 3), i * 3))
    const scanPos = positions.map((v, i) => v + [100, -50, 7][i % 3])
    const match = matchColours({ positions, indices, colours }, scanPos, scanIdx)
    order.forEach((t, i) => expect(match.colours[i]).toBe(colours[t]))
    expect(match.found).toBe(match.coloured)
  })
})

describe('the OBJ written', () => {
  it('writes a vertex once for each colour round it', () => {
    // Two triangles sharing an edge, in two colours.
    const mesh = {
      positions: Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
      labels: Uint8Array.from([1, 2]),
    }
    const text = new TextDecoder().decode(buildColourObj(mesh, ['#ff0000', '#0000ff'], '#808080', null, 'test').bytes)
    const vs = text.split('\n').filter((l) => l.startsWith('v '))
    expect(vs).toHaveLength(6)
    expect(vs[0]).toMatch(/ 1 0 0$/)
    expect(text.split('\n').filter((l) => l.startsWith('f '))).toEqual(['f 1 2 3', 'f 4 5 6'])
  })
})
