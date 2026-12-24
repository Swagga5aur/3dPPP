// SPDX-License-Identifier: AGPL-3.0-only
// Parts shaped alike: claws found by their shape, however turned or
// mirrored, and told from a bigger claw or a flat patch.
import { describe, expect, it } from 'vitest'
import { alikeParts, partShape, partShapes, unlike } from '../../../src/paint/partShapes'

type Mesh = { positions: number[]; indices: number[] }

/** A claw: a cone open at its base, `r` across the base and `h` tall,
 *  in rings so its triangles are of a size. */
function cone(r: number, h: number, segments = 24, rings = 12): Mesh {
  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i < rings; i++) {
    const z = (h * i) / rings
    const rr = r * (1 - i / rings)
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2
      positions.push(rr * Math.cos(a), rr * Math.sin(a), z)
    }
  }
  positions.push(0, 0, h)
  const apex = rings * segments
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < segments; k++) {
      const a = i * segments + k
      const b = i * segments + ((k + 1) % segments)
      if (i === rings - 1) {
        indices.push(a, b, apex)
        continue
      }
      const c = a + segments
      const d = b + segments
      indices.push(a, b, d, a, d, c)
    }
  return { positions, indices }
}

/** A flat disc of radius `r`, in rings. */
function disc(r: number, segments = 24, rings = 8): Mesh {
  const positions: number[] = [0, 0, 0]
  const indices: number[] = []
  for (let i = 1; i <= rings; i++)
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2
      positions.push(((r * i) / rings) * Math.cos(a), ((r * i) / rings) * Math.sin(a), 0)
    }
  const at = (i: number, k: number) => (i === 0 ? 0 : 1 + (i - 1) * segments + (k % segments))
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < segments; k++) {
      if (i === 0) indices.push(0, at(1, k), at(1, k + 1))
      else indices.push(at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k), at(i + 1, k + 1), at(i, k + 1))
    }
  return { positions, indices }
}

/** The mesh turned about x then z, mirrored in x if asked, and moved. */
function moved(m: Mesh, ax: number, az: number, mirror: boolean, by: [number, number, number]): Mesh {
  const positions: number[] = []
  for (let v = 0; v < m.positions.length; v += 3) {
    let [x, y, z] = [m.positions[v], m.positions[v + 1], m.positions[v + 2]]
    ;[y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)]
    ;[x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)]
    if (mirror) x = -x
    positions.push(x + by[0], y + by[1], z + by[2])
  }
  return { positions, indices: m.indices.slice() }
}

/** Meshes put together as one, with each triangle's part. */
function together(meshes: Mesh[]) {
  const positions: number[] = []
  const indices: number[] = []
  const of: number[] = []
  meshes.forEach((m, p) => {
    const base = positions.length / 3
    positions.push(...m.positions)
    for (const i of m.indices) indices.push(i + base)
    for (let t = 0; t < m.indices.length / 3; t++) of.push(p)
  })
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), of: Int32Array.from(of) }
}

const whole = (m: Mesh) => {
  const { positions, indices } = together([m])
  return partShape(positions, indices, Array.from({ length: indices.length / 3 }, (_, t) => t))
}

describe('parts shaped alike', () => {
  it('finds a claw like another however it is turned, moved or mirrored', () => {
    const claw = whole(cone(1, 4))
    const other = whole(moved(cone(1, 4), 1.1, 2.3, true, [30, -5, 12]))
    expect(unlike(claw, other)).toBeLessThan(0.05)
  })

  it('tells a claw from one twice its size, and from a flat patch of its area', () => {
    const claw = whole(cone(1, 4))
    expect(unlike(claw, whole(cone(2, 8)))).toBeGreaterThan(0.9)
    // A disc of about the claw's area: πr² = π·1·√17 ≈ 13.
    expect(unlike(claw, whole(disc(Math.sqrt(Math.sqrt(17)))))).toBeGreaterThan(0.5)
  })

  it('tells a stubby claw from a long one of the same area', () => {
    // r·√(r² + h²) kept the same: 1·√17 ≈ 4.12 against 2·√(4 + h²).
    const h = Math.sqrt((Math.sqrt(17) / 2) ** 2 - 4)
    expect(unlike(whole(cone(1, 4)), whole(cone(2, h)))).toBeGreaterThan(0.3)
  })

  it('finds the claws among the parts of a model, not the patch nor the claw clicked', () => {
    const { positions, indices, of } = together([
      cone(1, 4),
      moved(cone(1, 4), 0.4, 0, false, [10, 0, 0]),
      disc(2),
      moved(cone(1.05, 4.1), 0, 1.5, true, [-10, 0, 0]),
      cone(2, 8),
    ])
    const shapes = partShapes(positions, indices, of, 5)
    expect(alikeParts(shapes[0], shapes, 0.3, new Set([0])).map((m) => m.part)).toEqual([1, 3])
  })
})
