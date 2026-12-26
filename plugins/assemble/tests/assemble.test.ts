// SPDX-License-Identifier: AGPL-3.0-only
// A closed tube cut in two, flat across by Manifold and along a ring drawn
// round it on its surface: both pieces closed, their volumes adding up to the
// tube's, the paint carried onto each and the cut's face coloured from round
// it; a peg grown on one piece and its hole, a clearance larger, in the
// other; dowel holes in both and the dowels; a connector too deep named as
// breaking out. And the pieces written as one 3MF of an object each.

import { beforeAll, describe, expect, it } from 'vitest'
import Module, { type ManifoldToplevel } from 'manifold-3d'
import { unzipSync, strFromU8 } from 'fflate'
import { cutByPlane, cutByRing, type Connectors } from '../core/cutSolid'
import { faceRegions, insideFace, planeFace } from '../core/cutFace'
import { fillLabels, meshVolume, openEdges, type PieceMesh } from '../core/pieceMesh'
import { closeRound } from '../core/closeRound'
import { earClip, edgeGraph, openPath, ringCap, SidesJoined, splitByRing } from '../core/ringCut'
import { buildPainted3mf } from '../../../src/core/painted3mf'

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await Module()
  wasm.setup()
})

/** A closed tube along Z, `rows` rings of `segs` vertices from z 0 to h,
 *  each end closed by a fan from its middle, wound outward. The lower half
 *  of its wall painted 1, the upper half 2, the ends bare. */
function tube(r: number, h: number, segs: number, rows: number): PieceMesh & { ringAt(row: number): number[] } {
  const p: number[] = []
  const idx: number[] = []
  const labels: number[] = []
  for (let j = 0; j < rows; j++) {
    const z = (h * j) / (rows - 1)
    for (let i = 0; i < segs; i++) p.push(r * Math.cos((2 * Math.PI * i) / segs), r * Math.sin((2 * Math.PI * i) / segs), z)
  }
  const at = (i: number, j: number) => j * segs + (i % segs)
  for (let j = 0; j + 1 < rows; j++) {
    for (let i = 0; i < segs; i++) {
      idx.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1))
      const l = j < (rows - 1) / 2 ? 1 : 2
      labels.push(l, l)
    }
  }
  const bottom = p.length / 3
  p.push(0, 0, 0)
  const top = p.length / 3
  p.push(0, 0, h)
  for (let i = 0; i < segs; i++) {
    idx.push(bottom, at(i + 1, 0), at(i, 0))
    labels.push(0)
    idx.push(top, at(i, rows - 1), at(i + 1, rows - 1))
    labels.push(0)
  }
  return {
    positions: Float32Array.from(p),
    indices: Uint32Array.from(idx),
    labels: Uint8Array.from(labels),
    ringAt: (row) => Array.from({ length: segs }, (_, i) => at(i, row)),
  }
}

const vertexCount = (m: PieceMesh) => m.positions.length / 3
/** The ring through the stops, closed round the back. */
const ringOf = (m: PieceMesh, stops: number[], fold: Float32Array | null = null): number[] => {
  const graph = edgeGraph(m.indices, vertexCount(m))
  const drawn = openPath(m.positions, graph, stops)
  return [...drawn, ...closeRound(m.positions, m.indices, graph, drawn, fold)!.slice(1, -1)]
}
/** The lowest and highest z of a piece. */
const zRange = (m: PieceMesh) => {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 2; i < m.positions.length; i += 3) {
    lo = Math.min(lo, m.positions[i])
    hi = Math.max(hi, m.positions[i])
  }
  return [lo, hi]
}

describe('the tube to cut', () => {
  it('is closed and wound outward', () => {
    const t = tube(5, 20, 32, 11)
    expect(openEdges(t.indices, vertexCount(t))).toBe(0)
    expect(meshVolume(t.positions, t.indices)).toBeGreaterThan(0)
  })
})

describe('a ring cut', () => {
  it('follows the surface from stop to stop round the tube', () => {
    const t = tube(5, 20, 32, 11)
    const row = t.ringAt(4)
    // The shortest way round on the tube's wall is along the row itself.
    expect(new Set(ringOf(t, [row[0], row[11], row[22]]))).toEqual(new Set(row))
  })

  it('closes round the back from points on the front alone', () => {
    const t = tube(5, 20, 32, 41)
    const row = t.ringAt(16)
    // An eighth of the way round, a quarter, about half, and nearly all of it.
    for (const stops of [[0, 4], [0, 4, 8], [0, 8, 15], [0, 9, 18], [0, 10, 20, 30]]) {
      const ring = ringOf(t, stops.map((i) => row[i]))
      expect(new Set(ring)).toEqual(new Set(row))
      const split = splitByRing(t, ring)
      for (const piece of [split.forward, split.backward]) expect(openEdges(piece.indices, vertexCount(piece))).toBe(0)
    }
  })

  it('closes round the back of a limb that thins and leans', () => {
    const t = tube(5, 40, 32, 81)
    const row = t.ringAt(40)
    for (let i = 0; i < t.positions.length; i += 3) {
      const z = t.positions[i + 2]
      const k = 1 - z / 60
      t.positions[i] = t.positions[i] * k + z * 0.4
      t.positions[i + 1] *= k
    }
    for (const stops of [[0, 5], [12, 16, 20], [20, 24, 28]]) {
      const split = splitByRing(t, ringOf(t, stops.map((i) => row[i])))
      // Round the limb, not round a patch of its front: an end in each piece.
      const ranges = [zRange(split.forward), zRange(split.backward)].sort((a, b) => a[0] - b[0])
      expect(ranges[0][1]).toBeLessThan(32)
      expect(ranges[1][0]).toBeGreaterThan(8)
    }
  })

  it('keeps to a groove round the back', () => {
    const t = tube(5, 20, 32, 41)
    const row = t.ringAt(18)
    const fold = new Float32Array(vertexCount(t))
    for (const v of row) fold[v] = 1
    // Points a little off the groove: it is found for the rest of the way.
    const ring = ringOf(t, [t.ringAt(17)[0], t.ringAt(17)[6]], fold)
    expect(ring.filter((v) => row.includes(v)).length).toBeGreaterThan(20)
  })

  it('parts the tube in two closed pieces, the paint carried and the cap coloured from round it', () => {
    const t = tube(5, 20, 32, 11)
    const split = splitByRing(t, t.ringAt(4))
    for (const piece of [split.forward, split.backward]) {
      expect(openEdges(piece.indices, vertexCount(piece))).toBe(0)
      expect(meshVolume(piece.positions, piece.indices)).toBeGreaterThan(0)
    }
    const whole = meshVolume(t.positions, t.indices)
    expect(meshVolume(split.forward.positions, split.forward.indices) + meshVolume(split.backward.positions, split.backward.indices)).toBeCloseTo(whole, 3)
    // The row is at z 8: one piece below it, one above.
    const ranges = [zRange(split.forward), zRange(split.backward)].sort((a, b) => a[0] - b[0])
    expect(ranges[0][1]).toBeCloseTo(8, 5)
    expect(ranges[1][0]).toBeCloseTo(8, 5)
    // The lower piece's wall is all 1, and its cap, met by that wall all
    // round, is 1 too: no triangle of it is bare but the end's fan.
    const lower = zRange(split.forward)[0] === 0 ? split.forward : split.backward
    const counts = [0, 0, 0]
    for (const l of lower.labels!) counts[l]++
    expect(counts[2]).toBe(0)
    expect(counts[0]).toBe(32)
    // The forward side lies the way the cap's normal points.
    const forwardAbove = zRange(split.forward)[0] > 7
    expect(split.cap.normal[2] > 0).toBe(forwardAbove)
  })

  it('refuses a ring that leaves the surface, or crosses itself', () => {
    const t = tube(5, 20, 32, 11)
    const row = t.ringAt(4)
    // From row[2] straight back to row[0] is no edge of the mesh.
    expect(() => splitByRing(t, [row[0], row[1], row[2]])).toThrow(/along the surface/)
    expect(() => splitByRing(t, [...row, row[3]])).toThrow(/crosses itself/)
  })
})

describe('a ring cut where the surface runs past the ring', () => {
  const meshOf = (m: InstanceType<ManifoldToplevel['Manifold']>): PieceMesh => {
    const mesh = m.getMesh()
    return { positions: Float32Array.from(mesh.vertProperties), indices: Uint32Array.from(mesh.triVerts), labels: new Uint8Array(mesh.triVerts.length / 3).fill(2) }
  }
  /** The vertex nearest a place. */
  const nearest = (p: PieceMesh, at: number[]) => {
    let best = 0
    let least = Infinity
    for (let v = 0; v < vertexCount(p); v++) {
      const d = Math.hypot(...at.map((x, k) => p.positions[v * 3 + k] - x))
      if (d < least) [best, least] = [v, d]
    }
    return best
  }
  /** Tubes bent round Y at x = 10, height 20. */
  const bent = () => wasm.Manifold.revolve(wasm.CrossSection.circle(1, 16).translate([4, 0]), 32).rotate([90, 0, 0]).translate([10, 0, 20])

  it('cuts through a tunnel from one side of it to the other', () => {
    const p = meshOf(wasm.Manifold.cylinder(40, 10, 10, 48).subtract(bent()).refineToLength(1.2))
    const ring = ringOf(p, [nearest(p, [-6, -8, 20]), nearest(p, [-10, 0, 20]), nearest(p, [-6, 8, 20])])
    expect(() => splitByRing(p, ring)).toThrow(SidesJoined)
    expect(() => cutByRing(null, p, ring, null, 'around')).toThrow(SidesJoined)
    const out = cutByRing(wasm, p, ring, null, 5)
    const volumes = [out.plus, out.minus].map((m) => meshVolume(m.positions, m.indices))
    expect(volumes[0] + volumes[1]).toBeCloseTo(meshVolume(p.positions, p.indices), -1)
    for (const v of volumes) expect(v).toBeGreaterThan(5000)
    for (const m of [out.plus, out.minus]) {
      expect(openEdges(m.indices, vertexCount(m))).toBe(0)
      expect(new Set(m.labels)).toEqual(new Set([2, 5]))
    }
    // The same way round as a cut along the surface: + is the side the
    // ring winds round anticlockwise.
    const [low, high] = zRange(out.plus)
    const up = ringCap(p.positions, ring).normal[2] > 0
    expect(up ? high : low).toBeCloseTo(up ? 40 : 0)
  })

  it('cuts the bridge by which a leg has grown onto the hem round it', () => {
    const { cylinder } = wasm.Manifold
    // A block with a hollow in its underside, a leg down out of the middle
    // of it, and a thin bridge from the leg to the hollow's wall.
    const hem = cylinder(20, 12, 12, 48).translate([0, 0, 20]).subtract(cylinder(8, 9, 9, 48).translate([0, 0, 20]))
    const bridge = wasm.Manifold.cube([8, 1, 1], true).translate([6.5, 0, 24])
    const p = meshOf(hem.add(cylinder(30, 4, 4, 32)).add(bridge).refineToLength(1))
    const ring = ringOf(p, [nearest(p, [-1, -4, 26.5]), nearest(p, [-4, 0, 26.5]), nearest(p, [-1, 4, 26.5])])
    expect(() => splitByRing(p, ring)).toThrow(SidesJoined)
    const out = cutByRing(wasm, p, ring, null, 5)
    const [leg, rest] = [out.plus, out.minus].sort((a, b) => meshVolume(a.positions, a.indices) - meshVolume(b.positions, b.indices))
    expect(zRange(leg)[0]).toBeCloseTo(0)
    expect(zRange(leg)[1]).toBeLessThan(28)
    expect(zRange(rest)[0]).toBeGreaterThan(19.9)
    expect(meshVolume(leg.positions, leg.indices) + meshVolume(rest.positions, rest.indices)).toBeCloseTo(meshVolume(p.positions, p.indices), -1)
    for (const m of [leg, rest]) expect(openEdges(m.indices, vertexCount(m))).toBe(0)
  })

  it('refuses a ring round one arm of a loop, which holds together the other way', () => {
    const p = meshOf(bent().refineToLength(0.5))
    const ring = ringOf(p, [nearest(p, [14, -1, 20]), nearest(p, [15, 0, 20]), nearest(p, [14, 1, 20])])
    expect(() => cutByRing(wasm, p, ring, null, 'around')).toThrow(/still hold together/)
  })
})

describe('a flat cut', () => {
  it('splits the tube by a plane into two closed pieces that keep their paint', () => {
    const t = tube(5, 20, 32, 11)
    const out = cutByPlane(wasm, t, [0, 0, 11], [0, 0, 1], null, 'around')
    for (const piece of [out.plus, out.minus]) expect(openEdges(piece.indices, vertexCount(piece))).toBe(0)
    expect(zRange(out.plus)[0]).toBeCloseTo(11, 4)
    expect(zRange(out.minus)[1]).toBeCloseTo(11, 4)
    const whole = meshVolume(t.positions, t.indices)
    expect(meshVolume(out.plus.positions, out.plus.indices) + meshVolume(out.minus.positions, out.minus.indices)).toBeCloseTo(whole, 2)
    // Above z 10 the wall was painted 2: the upper piece is 2 but for its
    // bare top, its cap coloured from the wall round it.
    const counts = [0, 0, 0]
    for (const l of out.plus.labels!) counts[l]++
    expect(counts[1]).toBe(0)
    expect(counts[2]).toBeGreaterThan(counts[0])
  })

  it('says so when the plane misses the piece', () => {
    const t = tube(5, 20, 32, 11)
    expect(() => cutByPlane(wasm, t, [0, 0, 30], [0, 0, 1], null, 'around')).toThrow()
  })

  it('grows a peg on one piece and makes its hole, a clearance larger, in the other', () => {
    const t = tube(5, 20, 32, 11)
    const plain = cutByPlane(wasm, t, [0, 0, 10], [0, 0, 1], null, 'around')
    const c: Connectors = { kind: 'peg', shape: 'round', size: 3, depth: 4, clearance: 0.2, pegOnPlus: false, points: [[0, 0, 10]], axis: [0, 0, 1] }
    const out = cutByPlane(wasm, t, [0, 0, 10], [0, 0, 1], c, 'around')
    expect(out.breaksOut).toEqual([])
    for (const piece of [out.plus, out.minus]) expect(openEdges(piece.indices, vertexCount(piece))).toBe(0)
    // The peg stands 4 up out of the lower piece.
    expect(zRange(out.minus)[1]).toBeCloseTo(14, 3)
    const pegArea = 48 * 0.5 * 1.5 * 1.5 * Math.sin((2 * Math.PI) / 48)
    const holeArea = 48 * 0.5 * 1.7 * 1.7 * Math.sin((2 * Math.PI) / 48)
    const grown = meshVolume(out.minus.positions, out.minus.indices) - meshVolume(plain.minus.positions, plain.minus.indices)
    const bored = meshVolume(plain.plus.positions, plain.plus.indices) - meshVolume(out.plus.positions, out.plus.indices)
    expect(grown).toBeCloseTo(pegArea * 4, 1)
    expect(bored).toBeCloseTo(holeArea * 4.2, 1)
  })

  it('makes dowel holes in both pieces and a dowel to print', () => {
    const t = tube(5, 20, 32, 11)
    const c: Connectors = { kind: 'dowel', shape: 'square', size: 2, depth: 3, clearance: 0.1, pegOnPlus: false, points: [[1, 1, 10], [-1.5, -1.5, 10]], axis: [0, 0, 1] }
    const out = cutByPlane(wasm, t, [0, 0, 10], [0, 0, 1], c, 'around')
    expect(out.breaksOut).toEqual([])
    expect(out.dowels).toHaveLength(2)
    for (const d of out.dowels) {
      expect(openEdges(d.indices, vertexCount(d))).toBe(0)
      expect(meshVolume(d.positions, d.indices)).toBeCloseTo(2 * 2 * 6, 3)
    }
  })

  it('names a connector that breaks out through the surface', () => {
    const t = tube(5, 20, 32, 11)
    // A hole 14 deep into a piece 10 tall comes out of its far end.
    const c: Connectors = { kind: 'peg', shape: 'round', size: 2, depth: 14, clearance: 0.2, pegOnPlus: true, points: [[0, 0, 10], [3, 0, 10]], axis: [0, 0, 1] }
    const out = cutByPlane(wasm, t, [0, 0, 10], [0, 0, 1], c, 'around')
    expect(out.breaksOut.length).toBeGreaterThan(0)
  })

  it('puts connectors into a ring cut too, on the ring\'s cap', () => {
    const t = tube(5, 20, 32, 11)
    const ring = t.ringAt(5)
    const split = splitByRing(t, ring)
    const c: Connectors = { kind: 'peg', shape: 'round', size: 3, depth: 3, clearance: 0.15, pegOnPlus: true, points: [[0, 0, 9]], axis: split.cap.normal }
    const out = cutByRing(wasm, t, ring, c, 'around')
    expect(out.breaksOut).toEqual([])
    for (const piece of [out.plus, out.minus]) expect(openEdges(piece.indices, vertexCount(piece))).toBe(0)
    // The paint comes through the booleans: below the ring is 1, above 2,
    // the peg's wall and its hole's taking the colour round them.
    const lower = zRange(out.plus)[0] === 0 ? out.minus : out.plus
    const upper = lower === out.plus ? out.minus : out.plus
    const share = (m: PieceMesh, l: number) => m.labels!.filter((x) => x === l).length / m.labels!.length
    expect(share(zRange(lower)[0] === 0 ? lower : upper, 1)).toBeGreaterThan(0.5)
    expect(share(zRange(upper)[1] === 20 ? upper : lower, 2)).toBeGreaterThan(0.5)
  })
})

describe('the face a cut opens', () => {
  it('is the section of the piece, with a place well inside it for a connector', () => {
    const t = tube(5, 20, 32, 11)
    const face = planeFace(t.positions, t.indices, [0, 0, 10.5], [0, 0, 1])
    expect(face.loops).toHaveLength(1)
    expect(insideFace(face, 0, 0)).toBe(true)
    expect(insideFace(face, 6, 0)).toBe(false)
    const [region] = faceRegions(face)
    expect(Math.hypot(region.x, region.y)).toBeLessThan(1e-6)
    expect(region.room).toBeGreaterThan(4.9)
  })
})

describe('ear clipping', () => {
  it('cuts an L into triangles that cover it once', () => {
    const xs = [0, 4, 4, 1, 1, 0]
    const ys = [0, 0, 1, 1, 3, 3]
    const tris = earClip(xs, ys)
    expect(tris).toHaveLength(12)
    let area = 0
    for (let k = 0; k < tris.length; k += 3) {
      const [a, b, c] = [tris[k], tris[k + 1], tris[k + 2]]
      const turn = ((xs[b] - xs[a]) * (ys[c] - ys[a]) - (ys[b] - ys[a]) * (xs[c] - xs[a])) / 2
      expect(turn).toBeGreaterThan(0)
      area += turn
    }
    expect(area).toBeCloseTo(6, 9)
  })
})

describe('colours filled in', () => {
  it('from the nearest triangle known, across the edges', () => {
    // Two triangles sharing an edge, and a third on the far one.
    const indices = Uint32Array.from([0, 1, 2, 2, 1, 3, 3, 1, 4])
    const out = fillLabels(indices, 5, Int16Array.from([3, -1, -1]))
    expect([...out]).toEqual([3, 3, 3])
  })
})

describe('the pieces as one 3MF', () => {
  it('writes an object each, its triangles in their colours', () => {
    const t = tube(5, 20, 16, 5)
    const split = splitByRing(t, t.ringAt(2))
    const built = buildPainted3mf(
      [
        { name: 'Lower', mesh: split.forward, offset: [0, 0, 0] },
        { name: 'Upper', mesh: split.backward, offset: [15, 0, 0] },
      ],
      ['#ff0000', '#00ff00'],
      '#8b9099',
      null,
      'Test',
    )
    const files = unzipSync(built.bytes)
    const model = strFromU8(files['3D/3dmodel.model'])
    expect(model.match(/<object /g)).toHaveLength(2)
    expect(model.match(/<item /g)).toHaveLength(2)
    expect(model).toContain('<m:color color="#FF0000"/>')
    expect(built.triangles).toBe(split.forward.indices.length / 3 + split.backward.indices.length / 3)
  })
})
