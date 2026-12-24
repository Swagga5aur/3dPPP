// SPDX-License-Identifier: AGPL-3.0-only
// Parts told apart by the grooves and creases between them.
import { describe, expect, it } from 'vitest'
import { SeamField } from '../../../src/paint/seams'

/** A height field over x ∈ [−10, 10], y ∈ [−5, 5], facing up. */
function surface(height: (x: number) => number, step = 0.25) {
  const nx = Math.round(20 / step), ny = Math.round(10 / step)
  const positions = new Float32Array((nx + 1) * (ny + 1) * 3)
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const x = -10 + i * step
      // A little noise, as a scan has.
      const noise = 0.003 * Math.sin(i * 12.9898 + j * 78.233)
      positions.set([x, -5 + j * step, height(x) + noise], (j * (nx + 1) + i) * 3)
    }
  const indices: number[] = []
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i
      indices.push(a, a + 1, a + nx + 2, a, a + nx + 2, a + nx + 1)
    }
  const idx = Uint32Array.from(indices)
  const middleX = (t: number) => (positions[idx[t * 3] * 3] + positions[idx[t * 3 + 1] * 3] + positions[idx[t * 3 + 2] * 3]) / 3
  const at = (x: number) => {
    for (let t = 0; t < idx.length / 3; t++) if (Math.abs(middleX(t) - x) < step) return t
    return -1
  }
  return { field: new SeamField(positions, idx), middleX, at, triangles: idx.length / 3 }
}

describe('parts by their seams', () => {
  it('takes the side of a groove clicked, up to its bottom', () => {
    const s = surface((x) => -Math.exp(-x * x))
    const left = s.field.part(s.at(-6), 2)
    const xs = left.map(s.middleX)
    expect(Math.max(...xs)).toBeLessThan(0.5)
    expect(Math.max(...xs)).toBeGreaterThan(-0.5)
    expect(Math.min(...xs)).toBeLessThan(-9.5)
    const right = s.field.part(s.at(6), 2).map(s.middleX)
    expect(Math.min(...right)).toBeGreaterThan(-0.5)
    // Clicked in the groove itself: the side it leans to.
    expect(s.field.part(s.at(-0.6), 2).map(s.middleX).every((x) => x < 0.5)).toBe(true)
  })

  it('crosses a groove broader than the radius set', () => {
    const s = surface((x) => -Math.exp(-x * x))
    expect(s.field.part(s.at(-6), 0.2).length).toBe(s.triangles)
  })

  it('crosses a broad ridge: a part bulges out, it does not part there', () => {
    const s = surface((x) => Math.exp(-(x / 2) * (x / 2)))
    expect(s.field.part(s.at(-6), 2).length).toBe(s.triangles)
  })

  it('parts at the foot of a narrow bump, which folds inward where it meets the surface', () => {
    const s = surface((x) => Math.exp(-x * x))
    const xs = s.field.part(s.at(-6), 2).map(s.middleX)
    expect(Math.max(...xs)).toBeLessThan(-0.5)
    // The bump itself, from its top.
    const top = s.field.part(s.at(0.1), 2).map(s.middleX)
    expect(Math.min(...top)).toBeGreaterThan(-2)
    expect(Math.max(...top)).toBeLessThan(2)
  })

  it('takes the whole of a surface with no seam', () => {
    const s = surface(() => 0)
    expect(s.field.part(s.at(3), 2).length).toBe(s.triangles)
  })

  it('stops at the inside corner of a coarse part, two triangles to a face', () => {
    // A floor at z = 0 for x < 0, and a wall at x = 0 rising from it: the
    // inside corner along y faces up and towards −x.
    const positions = Float32Array.from([
      -4, 0, 0, 0, 0, 0, 0, 4, 0, -4, 4, 0, // floor
      0, 0, 4, 0, 4, 4, // the wall's top
    ])
    const indices = Uint32Array.from([0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2])
    const field = new SeamField(positions, indices)
    expect(field.part(0, 10).sort()).toEqual([0, 1])
    expect(field.part(3, 10).sort()).toEqual([2, 3])
  })
})
