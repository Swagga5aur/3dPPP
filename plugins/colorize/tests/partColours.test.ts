// SPDX-License-Identifier: AGPL-3.0-only
// A picture laid by the model's parts: each part one colour, whole and all
// round, unless it wears a pattern; colours left out take no vote.
import { describe, expect, it } from 'vitest'
import { DepthBuffer, fitPicture, triangleLabels, ViewPlane, type Projection } from '../core/pictureMapping'
import { meanColourAt, nearestTriangle, paintParts, paintSeedParts, paletteLabelAt, seedPart, seedsOf, voteParts } from '../core/partColours'
import { PictureSampler, plateMesh } from '../core/imagePlate'
import { SeamField } from '../../../src/paint/seams'
import { LabelNeighbourhood, outvoted } from '../core/neighbourhood'
import { edgeNeighbours, TrianglePaint } from '../../../src/paint/trianglePaint'
import type { Hex } from '../../../src/paint/palette'

const TOP = new ViewPlane({ dir: [0, 0, -1], up: [0, 1, 0] })
const palette: Hex[] = ['#ff0000', '#0000ff']

/** A picture 20 × 10, the plate's shape, red or blue by column. */
function stripes(cols: number, redAt: (i: number) => boolean): PictureSampler {
  const rows = cols / 2
  const rgba = new Uint8Array(cols * rows * 4)
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) rgba.set(redAt(i) ? [255, 0, 0, 255] : [0, 0, 255, 255], (j * cols + i) * 4)
  return new PictureSampler(rgba, cols, rows, palette)
}

/** A 20 × 10 plate, 2 thick, split into its left and right halves. */
function plate() {
  const { positions, indices } = plateMesh(8, 4, 20, 10, 2)
  const paint = new TrianglePaint(positions, indices)
  const of = new Int32Array(paint.triangles)
  const middleX = (t: number) => [0, 1, 2].reduce((s, c) => s + positions[indices[t * 3 + c] * 3], 0) / 3
  for (let t = 0; t < paint.triangles; t++) of[t] = middleX(t) < 10 ? 0 : 1
  return { paint, parts: { of, count: 2 }, middleX }
}

function projection(paint: TrianglePaint, sampler: PictureSampler, labels = [0, 1, 2]): Projection {
  const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, TOP)
  return { view: TOP, toPicture: fitPicture([], depth.box, sampler.cols, sampler.rows), sampler, labels, depth }
}

describe('the picture read at each triangle', () => {
  it('takes a pair’s look as the mean of the opaque pixels round its spot', () => {
    // 10 × 10: left half #204060, right half see-through but for a red
    // pixel far off.
    const rgba = new Uint8Array(400)
    for (let j = 0; j < 10; j++)
      for (let i = 0; i < 10; i++) if (i < 5) rgba.set([0x20, 0x40, 0x60, 255], (j * 10 + i) * 4)
    rgba.set([255, 0, 0, 255], (9 * 10 + 9) * 4)
    expect(meanColourAt(rgba, 10, 10, 0.45, 0.5)).toBe('#204060')
    expect(meanColourAt(rgba, 10, 10, 0.95, 0.95)).toBe('#ff0000')
  })

  it('gives the top its colour by column and the hidden underside none', () => {
    const { paint, middleX } = plate()
    const read = triangleLabels(paint, projection(paint, stripes(20, (i) => i < 10)))
    const pos = paint.vertexPositions()
    const top = Math.max(...Array.from({ length: pos.length / 3 }, (_, v) => pos[v * 3 + 2]))
    let tops = 0
    for (let t = 0; t < paint.triangles; t++) {
      const z = [0, 1, 2].reduce((s, c) => s + pos[paint.indices[t * 3 + c] * 3 + 2], 0) / 3
      if (z < top - 1e-6) {
        if (z < top - 2 + 1e-6) expect(read[t]).toBe(0)
        continue
      }
      tops++
      const x = middleX(t)
      if (x < 9) expect(read[t]).toBe(1)
      if (x > 11) expect(read[t]).toBe(2)
    }
    expect(tops).toBeGreaterThan(0)
  })
})

describe('a picture laid by parts', () => {
  it('paints each part whole in the colour covering most of it, its hidden underside too', () => {
    const { paint, parts } = plate()
    // Red over the left half and a little of the right: the right still
    // votes blue, as it mostly is.
    const p = projection(paint, stripes(20, (i) => i < 11))
    const votes = voteParts(paint, p, parts, 0.25)
    expect(votes.map((v) => v.label)).toEqual([1, 2])
    expect(votes[1].second).toBeGreaterThan(0)
    const done = paintParts(paint, parts, votes)
    for (let t = 0; t < paint.triangles; t++) expect(paint.node(t)).toBe(parts.of[t] === 0 ? 1 : 2)
    expect(done.whole).toBe(2)
    expect(done.patterned).toBe(0)
  })

  it('keeps a part that wears a pattern for laying pixel by pixel', () => {
    const { paint, parts } = plate()
    // Stripes over the right half only.
    const p = projection(paint, stripes(20, (i) => i < 10 || i % 4 < 2))
    const votes = voteParts(paint, p, parts, 0.25)
    expect(votes[0]).toMatchObject({ label: 1, pattern: false })
    expect(votes[1]).toMatchObject({ label: 0, pattern: true })
    const done = paintParts(paint, parts, votes)
    for (let t = 0; t < paint.triangles; t++) {
      expect(done.pattern[t]).toBe(parts.of[t] === 1 ? 1 : 0)
      if (parts.of[t] === 1) expect(paint.node(t)).toBe(0)
    }
  })

  it('paints a part of hundreds of thousands of triangles whole', () => {
    // More triangles than a call takes arguments: this overflowed the stack.
    const { positions, indices } = plateMesh(300, 300, 20, 10, 2)
    const paint = new TrianglePaint(positions, indices)
    expect(paint.triangles).toBeGreaterThan(300_000)
    const parts = { of: new Int32Array(paint.triangles), count: 1 }
    const done = paintParts(paint, parts, [{ label: 1, pattern: false, first: 1, second: 0 }])
    expect(done.changed.length).toBe(paint.triangles)
  })

  it('gives a colour left out no vote', () => {
    const { paint, parts } = plate()
    // Blue left out: the right half, all blue, is left as it was.
    const p = projection(paint, stripes(20, (i) => i < 10), [0, 1, 0])
    const votes = voteParts(paint, p, parts, 0.25)
    expect(votes.map((v) => v.label)).toEqual([1, 0])
  })
})

describe('parts agreeing with their neighbours', () => {
  /** A 20 × 10 plate cut across into ten slices 2 wide, under a picture 40
   *  × 20 mostly red: slice 2 falls on green (left out), slice 4 half
   *  blue, slice 7 all blue. */
  function slices() {
    const { positions, indices } = plateMesh(40, 20, 20, 10, 2)
    const paint = new TrianglePaint(positions, indices)
    const of = new Int32Array(paint.triangles)
    for (let t = 0; t < paint.triangles; t++) {
      const x = [0, 1, 2].reduce((s, c) => s + positions[indices[t * 3 + c] * 3], 0) / 3
      of[t] = Math.min(9, Math.max(0, Math.floor(x / 2)))
    }
    const cols = 40, rows = 20
    const rgba = new Uint8Array(cols * rows * 4)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const c = i >= 8 && i < 12 ? [0, 255, 0, 255] : (i >= 16 && i < 18) || (i >= 28 && i < 32) ? [0, 0, 255, 255] : [255, 0, 0, 255]
        rgba.set(c, (j * cols + i) * 4)
      }
    const sampler = new PictureSampler(rgba, cols, rows, ['#ff0000', '#0000ff', '#00ff00'])
    return { paint, parts: { of, count: 10 }, p: projection(paint, sampler, [0, 1, 2, 0]) }
  }

  it('alone, each part takes what lies over it', () => {
    const { paint, parts, p } = slices()
    const votes = voteParts(paint, p, parts, 0.9, null, 0)
    expect(votes[2].label).toBe(0)
    expect(votes[7].label).toBe(2)
  })

  it('agreeing, a mixed part follows the parts round it, a clear one keeps its colour, and a missed one is filled', () => {
    const { paint, parts, p } = slices()
    const votes = voteParts(paint, p, parts, 0.9, null, 0.5)
    expect(votes[2].label).toBe(1)
    expect(votes[4].label).toBe(1)
    expect(votes[7].label).toBe(2)
    expect(votes.filter((_, i) => i !== 7).every((v) => v.label === 1)).toBe(true)
  })

  it('takes no small part for one wearing a pattern', () => {
    const { paint, parts, p } = slices()
    // Every part is a tenth of the plate: big enough to wear one.
    expect(voteParts(paint, p, parts, 0.25, null, 0.5)[4].pattern).toBe(true)
  })
})

describe('the parts at the pairs', () => {
  const pal: [number, number, number][] = [
    [255, 0, 0],
    [0, 0, 255],
    [120, 70, 30],
  ]

  it('reads the palette colour nearest the picture round a spot, by the side most of it lies on', () => {
    // 20 × 20: left half dark brown with a light streak, right half blue,
    // the top row see-through.
    const cols = 20, rows = 20
    const rgba = new Uint8Array(cols * rows * 4)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) rgba.set(i < 10 ? (i === 4 ? [200, 150, 110, 255] : [90, 50, 20, 255]) : [10, 10, 230, 255], (j * cols + i) * 4)
    for (let i = 0; i < cols; i++) rgba[i * 4 + 3] = 0
    expect(paletteLabelAt(rgba, cols, rows, 0.2, 0.5, pal)).toBe(3)
    expect(paletteLabelAt(rgba, cols, rows, 0.42, 0.5, pal)).toBe(3)
    expect(paletteLabelAt(rgba, cols, rows, 0.8, 0.5, pal)).toBe(2)
    expect(paletteLabelAt(rgba, cols, rows, 0.5, 0, pal, 0)).toBe(0)
  })

  it('paints the part at each pair’s spot on the model, later pairs over earlier', () => {
    const { paint } = plate()
    const tri = nearestTriangle(paint, [5, 5, 2])
    expect(tri).toBeGreaterThanOrEqual(0)
    const halves = {
      part: (seed: number) => {
        const left = plate().middleX(seed) < 10
        return Array.from({ length: paint.triangles }, (_, t) => t).filter((t) => plate().middleX(t) < 10 === left)
      },
      pockets: () => [],
      split: () => {
        throw new Error('no part here holds two colours')
      },
    }
    const { changed, split } = paintSeedParts(paint, halves, [{ tri, label: 1 }, { tri: nearestTriangle(paint, [15, 5, 2]), label: 2 }], 1, null)
    expect(split).toBe(0)
    expect(changed.length).toBe(paint.triangles)
    const { middleX } = plate()
    for (let t = 0; t < paint.triangles; t++) expect(paint.node(t)).toBe(middleX(t) < 10 ? 1 : 2)
  })

  it('takes the whole of a flat plate, one part, from one pair', () => {
    const { positions, indices } = plateMesh(8, 4, 20, 10, 2)
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const { changed } = paintSeedParts(paint, field, [{ tri: nearestTriangle(paint, [5, 5, 2]), label: 3 }], 1, 0.1)
    expect(changed.length).toBe(paint.triangles)
  })

  it('splits a part holding pairs of different colours along its faint groove, not halfway between them', () => {
    // A plate with a shallow groove across its top at x = 13: too faint to
    // be a seam, so one part.
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    const top = Math.max(...Array.from({ length: positions.length / 3 }, (_, v) => positions[v * 3 + 2]))
    for (let v = 0; v < positions.length / 3; v++) {
      const x = positions[v * 3]
      if (positions[v * 3 + 2] === top) positions[v * 3 + 2] -= 0.12 * Math.max(0, 1 - Math.abs(x - 13) / 1.5)
    }
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const radius = 4
    const left = nearestTriangle(paint, [3, 5, top]), right = nearestTriangle(paint, [17, 5, top])
    expect(field.part(left, radius).length).toBe(paint.triangles)
    const { split } = paintSeedParts(
      paint,
      field,
      [
        { tri: left, label: 1 },
        { tri: right, label: 2 },
      ],
      radius,
      null,
    )
    expect(split).toBe(1)
    // Halfway between the pairs is x = 10; the groove, at 13, holds the
    // boundary.
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    for (let t = 0; t < paint.triangles; t++) {
      if (mid(t, 2) < top - 0.2) continue
      const x = mid(t, 0)
      if (x < 12) expect(paint.node(t)).toBe(1)
      if (x > 14) expect(paint.node(t)).toBe(2)
    }
  })
})

describe('colours spread from the pairs along the grooves', () => {
  it('meets at the groove between two colours, and stays out of what is closed to it', () => {
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    for (let v = 0; v < positions.length / 3; v++) {
      if (positions[v * 3 + 2] === top) positions[v * 3 + 2] -= 0.12 * Math.max(0, 1 - Math.abs(positions[v * 3] - 13) / 1.5)
    }
    const field = new SeamField(positions, indices)
    const n = indices.length / 3
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const labels = new Int32Array(n)
    const open = new Uint8Array(n).fill(1)
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.2) open[t] = 0
      else if (mid(t, 0) < 2) labels[t] = 1
      else if (mid(t, 0) > 18) labels[t] = 2
    }
    field.grow(labels, 4, open)
    for (let t = 0; t < n; t++) {
      if (!open[t]) {
        expect(labels[t]).toBe(0)
        continue
      }
      if (mid(t, 0) < 12) expect(labels[t]).toBe(1)
      if (mid(t, 0) > 14) expect(labels[t]).toBe(2)
    }
  })

  it('crosses fur — grooves packed close — rather than running along it in stripes', () => {
    const { positions, indices } = plateMesh(160, 80, 40, 20, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    // Strands along x, a groove every 2 across y.
    for (let v = 0; v < positions.length / 3; v++) {
      if (positions[v * 3 + 2] !== top) continue
      const y = positions[v * 3 + 1]
      const off = Math.abs(y - 2 * Math.round(y / 2))
      positions[v * 3 + 2] -= 0.3 * Math.max(0, 1 - off / 0.5)
    }
    const field = new SeamField(positions, indices)
    const n = indices.length / 3
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const labels = new Int32Array(n)
    const open = new Uint8Array(n).fill(1)
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.4) open[t] = 0
      else if (mid(t, 0) < 1) labels[t] = 1
      else if (mid(t, 1) < 1 && mid(t, 0) > 4) labels[t] = 2
    }
    field.grow(labels, 1, open)
    // Far along the strands from the left, a few across them from the
    // bottom: the bottom's colour, not the left's run down the channels.
    let near = 0, bottoms = 0
    for (let t = 0; t < n; t++) {
      if (!open[t] || mid(t, 0) < 30 || mid(t, 1) < 3 || mid(t, 1) > 7) continue
      near++
      if (labels[t] === 2) bottoms++
    }
    expect(near).toBeGreaterThan(0)
    expect(bottoms / near).toBeGreaterThan(0.95)
  })

  it('keeps fur’s colour in the fur and smooth skin’s out of it, nearer pair or not', () => {
    const { positions, indices } = plateMesh(160, 80, 40, 20, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    // Fur, strands along y, over x < 26; smooth beyond.
    for (let v = 0; v < positions.length / 3; v++) {
      if (positions[v * 3 + 2] !== top) continue
      const x = positions[v * 3]
      const off = Math.abs(x - 2 * Math.round(x / 2))
      if (x < 26) positions[v * 3 + 2] -= 0.3 * Math.max(0, 1 - off / 0.5)
    }
    const field = new SeamField(positions, indices)
    const n = indices.length / 3
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const labels = new Int32Array(n)
    const open = new Uint8Array(n).fill(1)
    // The fur's pair far off to the left — in from the plate's edge, whose
    // smooth sides thin the fur there — the skin's near the fur.
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.4) open[t] = 0
      else if (mid(t, 0) > 6 && mid(t, 0) < 7) labels[t] = 1
      else if (mid(t, 0) > 33 && mid(t, 0) < 34) labels[t] = 2
    }
    field.grow(labels, 1, open)
    let fur = 0, furs = 0
    for (let t = 0; t < n; t++) {
      if (!open[t] || mid(t, 0) < 15 || mid(t, 0) > 23) continue
      fur++
      if (labels[t] === 1) furs++
    }
    expect(fur).toBeGreaterThan(0)
    expect(furs / fur).toBeGreaterThan(0.95)
  })

  it('takes the picture round each spot, so highlights on fur read as skin are outvoted', () => {
    const { positions, indices } = plateMesh(160, 80, 40, 20, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    for (let v = 0; v < positions.length / 3; v++) {
      if (positions[v * 3 + 2] !== top) continue
      const x = positions[v * 3]
      const off = Math.abs(x - 2 * Math.round(x / 2))
      if (x < 26) positions[v * 3 + 2] -= 0.3 * Math.max(0, 1 - off / 0.5)
    }
    const field = new SeamField(positions, indices)
    const n = indices.length / 3
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const seeds = new Int32Array(n)
    const open = new Uint8Array(n).fill(1)
    const shown = new Int32Array(n)
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.4) {
        open[t] = 0
        continue
      }
      // Fur shown as fur, but a third of it, in patches, lit to skin's
      // colour.
      const patch = Math.floor(mid(t, 0) / 1.5) * 1000 + Math.floor(mid(t, 1) / 1.5)
      const lit = (Math.imul(patch + 7, 2654435761) >>> 0) % 100 < 35
      shown[t] = mid(t, 0) < 26 && !lit ? 1 : 2
      if (mid(t, 0) > 6 && mid(t, 0) < 7) seeds[t] = 1
      else if (mid(t, 0) > 27 && mid(t, 0) < 28) seeds[t] = 2
    }
    const near = new LabelNeighbourhood(positions, indices, shown, 1)
    const furShare = (labels: Int32Array) => {
      let all = 0, fur = 0
      for (let t = 0; t < n; t++)
        if (open[t] && mid(t, 0) > 8 && mid(t, 0) < 23) {
          all++
          if (labels[t] === 1) fur++
        }
      return fur / all
    }
    const alone = seeds.slice()
    field.grow(alone, 1, open, (t, label) => (shown[t] === label ? 0 : 1))
    const round = seeds.slice()
    field.grow(round, 1, open, (t, label) => outvoted(1 - (near.share(t)?.[label] ?? 1)))
    expect(furShare(alone)).toBeLessThan(0.95)
    expect(furShare(round)).toBeGreaterThan(0.99)
  })

  it('keeps a smooth band’s colour — a tie through fur — on the band where a picture shows it there', () => {
    // Fur, strands along y, over the whole top; a raised smooth band along
    // y at 18.5 < x < 21.5, narrower than the stretch the fur is weighed
    // over, its edges steps: its edges' grooves taken for the fur's, so
    // only the picture keeps its colour in.
    const { positions, indices } = plateMesh(160, 80, 40, 20, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    for (let v = 0; v < positions.length / 3; v++) {
      if (positions[v * 3 + 2] !== top) continue
      const x = positions[v * 3]
      const off = Math.abs(x - 2 * Math.round(x / 2))
      if (x >= 18.5 && x <= 21.5) positions[v * 3 + 2] += 0.4
      else positions[v * 3 + 2] -= 0.3 * Math.max(0, 1 - off / 0.5)
    }
    const field = new SeamField(positions, indices)
    const n = indices.length / 3
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const labels = new Int32Array(n)
    const open = new Uint8Array(n).fill(1)
    // The fur's pairs far off on either side, the band's one on it.
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.4) open[t] = 0
      else if ((mid(t, 0) > 4 && mid(t, 0) < 5) || (mid(t, 0) > 30 && mid(t, 0) < 31)) labels[t] = 1
      else if (mid(t, 0) > 19.5 && mid(t, 0) < 20.5 && mid(t, 1) > 9 && mid(t, 1) < 11) labels[t] = 2
    }
    const free = labels.slice()
    field.grow(free, 1, open)
    // The picture, a little off as a picture laid through pairs is: the
    // band shown a quarter wider on one side.
    const shown = new Int32Array(n)
    for (let t = 0; t < n; t++) if (open[t]) shown[t] = mid(t, 0) > 18.25 && mid(t, 0) < 22 ? 2 : 1
    const near = new LabelNeighbourhood(positions, indices, shown, 1)
    field.grow(labels, 1, open, (t, label) => outvoted(1 - (near.share(t)?.[label] ?? 1)))
    const leaked = (l: Int32Array) => {
      let all = 0, out = 0
      for (let t = 0; t < n; t++)
        if (open[t] && ((mid(t, 0) > 10 && mid(t, 0) < 18) || (mid(t, 0) > 22.5 && mid(t, 0) < 29))) {
          all++
          if (l[t] === 2) out++
        }
      return out / all
    }
    // Without the picture it spills, as on the shoulder of a model.
    expect(leaked(free)).toBeGreaterThan(0.1)
    // The picture read round each spot, by cells a radius across: where it
    // changes is known to a cell, so the fur within one of the picture's
    // edge may go either way.
    let fur = 0, bands = 0, band = 0, own = 0
    for (let t = 0; t < n; t++) {
      if (!open[t]) continue
      const x = mid(t, 0)
      if ((x > 10 && x < 17.25) || (x > 23 && x < 29)) {
        fur++
        if (labels[t] === 2) bands++
      } else if (x > 18.8 && x < 21.2) {
        band++
        if (labels[t] === 2) own++
      }
    }
    expect(bands / fur).toBeLessThan(0.05)
    expect(own / band).toBeGreaterThan(0.95)
  })
})

describe('a wall drawn a few dots at a time', () => {
  /** A 20 × 10 plate, a faint groove across its top at x = 13. */
  function grooved() {
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    for (let v = 0; v < positions.length / 3; v++)
      if (positions[v * 3 + 2] === top) positions[v * 3 + 2] -= 0.12 * Math.max(0, 1 - Math.abs(positions[v * 3] - 13) / 1.5)
    const paint = new TrianglePaint(positions, indices)
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    return { positions, indices, paint, top, mid, field: new SeamField(positions, indices) }
  }

  it('follows the groove between its dots, though they lie off it', () => {
    const { paint, top, mid, field } = grooved()
    const dots = [nearestTriangle(paint, [12, 1, top]), nearestTriangle(paint, [14, 5, top]), nearestTriangle(paint, [12, 9, top])]
    const wall = field.wall(dots, 4)
    const inner = wall.filter((t) => mid(t, 1) > 2.5 && mid(t, 1) < 3.5 && mid(t, 2) > top - 0.5)
    expect(inner.length).toBeGreaterThan(0)
    for (const t of inner) expect(Math.abs(mid(t, 0) - 13)).toBeLessThan(1)
  })

  it('keeps the colours apart where it runs, its own triangles taking the sides', () => {
    // Smooth, no groove: the colours would meet halfway, at x = 10; a wall
    // at x = 6 moves the meeting there.
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const n = paint.triangles
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const wall = new Uint8Array(n)
    for (const t of field.wall([nearestTriangle(paint, [6, 0.2, top]), nearestTriangle(paint, [6, 9.8, top])], 2)) wall[t] = 1
    const labels = new Int32Array(n)
    const open = new Uint8Array(n)
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.2) continue
      open[t] = wall[t] ? 0 : 1
      if (mid(t, 0) < 1) labels[t] = 1
      else if (mid(t, 0) > 19) labels[t] = 2
    }
    field.grow(labels, 2, open)
    const bare = new Uint8Array(n)
    for (let t = 0; t < n; t++) bare[t] = wall[t] && mid(t, 2) > top - 0.2 ? 1 : 0
    field.fillIn(labels, bare)
    for (let t = 0; t < n; t++) {
      if (mid(t, 2) < top - 0.2) continue
      expect(labels[t]).not.toBe(0)
      if (mid(t, 0) < 5.5) expect(labels[t]).toBe(1)
      if (mid(t, 0) > 6.5) expect(labels[t]).toBe(2)
    }
  })

  it('closed round as a ring from dots on the front of a limb, holds all round it', () => {
    // A tube along x, 20 long, radius 2 — an arm — with a faint groove
    // round it at x = 4, a wrist: too faint to stop the colours, deep
    // enough for a wall to follow.
    const nx = 160, na = 48, R = 2
    const positions = new Float32Array((nx + 1) * na * 3)
    for (let i = 0; i <= nx; i++) {
      const x = (20 * i) / nx
      const r = R - 0.15 * Math.max(0, 1 - Math.abs(x - 4) / 0.6)
      for (let j = 0; j < na; j++) {
        const a = (2 * Math.PI * j) / na
        positions.set([x, r * Math.cos(a), r * Math.sin(a)], (i * na + j) * 3)
      }
    }
    const tris: number[] = []
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < na; j++) {
        const a = i * na + j, b = i * na + ((j + 1) % na), c = (i + 1) * na + j, d = (i + 1) * na + ((j + 1) % na)
        tris.push(a, b, d, a, d, c)
      }
    const indices = new Uint32Array(tris)
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const n = paint.triangles
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    // Dots across the front only, the side facing +z, a little off the
    // groove.
    const dots = [
      [4.3, -1.6, 1.2],
      [3.8, 0, 2],
      [4.3, 1.6, 1.2],
    ].map((p) => nearestTriangle(paint, p as [number, number, number]))
    const run = (ring: boolean) => {
      const wall = new Uint8Array(n)
      for (const t of field.wall(dots, 1, ring)) wall[t] = 1
      const labels = new Int32Array(n)
      const open = new Uint8Array(n)
      for (let t = 0; t < n; t++) {
        open[t] = wall[t] ? 0 : 1
        if (mid(t, 0) < 1) labels[t] = 1
        else if (mid(t, 0) > 19) labels[t] = 2
      }
      field.grow(labels, 1, open)
      let past = 0, ones = 0
      for (let t = 0; t < n; t++)
        if (mid(t, 0) > 5 && mid(t, 0) < 8) {
          past++
          if (labels[t] === 1) ones++
        }
      return ones / past
    }
    // Open, the first colour goes round the back, past the wrist.
    expect(run(false)).toBeGreaterThan(0.1)
    // Closed round, none of it does.
    expect(run(true)).toBe(0)
  })

  it('cuts the part at a pair: only the pair’s side of the wall is painted', () => {
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    // A wall right round the plate's top and down its sides at x = 10.
    const wall = new Uint8Array(paint.triangles)
    const dots = [
      [10, 5, top],
      [10, 0, top - 1],
      [10, 5, top - 2],
      [10, 10, top - 1],
      [10, 5, top],
    ].map((p) => nearestTriangle(paint, p as [number, number, number]))
    for (const t of field.wall(dots, 2)) wall[t] = 1
    const seed = nearestTriangle(paint, [3, 5, top])
    paintSeedParts(paint, field, [{ tri: seed, label: 1 }], 2, null, wall)
    for (let t = 0; t < paint.triangles; t++) {
      if (mid(t, 0) < 9) expect(paint.node(t)).toBe(1)
      if (mid(t, 0) > 11) expect(paint.node(t)).toBe(0)
    }
  })
})

describe('a wall between a pair’s part and the spread', () => {
  it('lets no colour out of the wall’s own triangles the part took', () => {
    // A fist and its arm as one smooth plate, a wall across at x = 10: the
    // fist's pair at x = 3 takes its side and the wall's triangles beside
    // it; the arm's at x = 19 paints its own part, and the rest spreads.
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const n = paint.triangles
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const wall = new Uint8Array(n)
    const dots = [
      [10, 5, top],
      [10, 0, top - 1],
      [10, 5, top - 2],
      [10, 10, top - 1],
      [10, 5, top],
    ].map((p) => nearestTriangle(paint, p as [number, number, number]))
    for (const t of field.wall(dots, 2)) wall[t] = 1
    // Only the fist's side is a part of its own here; the arm's pair paints
    // just the triangle under it, as a pair on fur painting one small clump.
    const { given } = paintSeedParts(paint, field, [{ tri: nearestTriangle(paint, [3, 5, top]), label: 1 }], 2, null, wall)
    const arm = nearestTriangle(paint, [19, 5, top])
    given[arm] = 2
    const open = new Uint8Array(n)
    for (let t = 0; t < n; t++) open[t] = given[t] === 0 && !wall[t] ? 1 : 0
    const grown = given.slice()
    field.grow(grown, 2, open, null, wall)
    for (let t = 0; t < n; t++) if (mid(t, 0) > 11) expect(grown[t]).toBe(2)
  })

  it('shows as a pair’s part what painting at it gives, cut by the wall', () => {
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const wall = new Uint8Array(paint.triangles)
    const dots = [
      [10, 5, top],
      [10, 0, top - 1],
      [10, 5, top - 2],
      [10, 10, top - 1],
      [10, 5, top],
    ].map((p) => nearestTriangle(paint, p as [number, number, number]))
    for (const t of field.wall(dots, 2)) wall[t] = 1
    const seed = nearestTriangle(paint, [3, 5, top])
    const { given } = paintSeedParts(paint, field, [{ tri: seed, label: 1 }], 2, null, wall)
    const part = seedPart(field, seed, 2, null, wall, edgeNeighbours(indices, positions.length / 3))
    const painted = [...given.keys()].filter((t) => given[t] === 1)
    expect(part.slice().sort((a, b) => a - b)).toEqual(painted)
    // The wall cuts it: the plate is one part, the pair's side of it less.
    expect(part.length).toBeLessThan(field.part(seed, 2).length * 0.8)
  })
})

describe('which seed painted a triangle', () => {
  // A strip of ten triangles, each touching the one before and after it.
  const strip = (n: number) => {
    const nb = new Int32Array(n * 3).fill(-1)
    for (let t = 0; t < n; t++) {
      if (t > 0) nb[t * 3] = t - 1
      if (t < n - 1) nb[t * 3 + 1] = t + 1
    }
    return nb
  }

  it('tells each triangle by the seed whose colour reaches it, and a part by the seed in it', () => {
    // Red parts at 1–2 (seed 0 at 1) and at 6–7 (seed 2 at 7), spread over
    // 0, 3, 4, 5 and 8; blue at 9 (seed 1); nothing painted nowhere.
    const painted = Int32Array.from([1, 1, 1, 1, 1, 1, 1, 1, 1, 2])
    const given = Int32Array.from([0, 1, 1, 0, 0, 0, 1, 1, 0, 2])
    const from = seedsOf(strip(10), [{ tri: 1, label: 1 }, { tri: 9, label: 2 }, { tri: 7, label: 1 }], painted, given)
    expect([...from]).toEqual([0, 0, 0, 0, 0, 2, 2, 2, 2, 1])
  })

  it('does not reach across another colour, nor where the run painted nothing', () => {
    const painted = Int32Array.from([1, 1, 2, 1, 0, 1])
    const given = Int32Array.from([1, 0, 2, 0, 0, 0])
    const from = seedsOf(strip(6), [{ tri: 0, label: 1 }, { tri: 2, label: 2 }], painted, given)
    expect([...from]).toEqual([0, 0, 1, -1, -1, -1])
  })
})

describe('a pair that keeps to its part', () => {
  /** A tie, the part x < 5 of a plate, and the fur beside it, bare but for
   *  the fur's pair far off at x = 19. */
  function setup() {
    const { positions, indices } = plateMesh(80, 40, 20, 10, 2)
    let top = -Infinity
    for (let v = 0; v < positions.length / 3; v++) top = Math.max(top, positions[v * 3 + 2])
    const paint = new TrianglePaint(positions, indices)
    const field = new SeamField(positions, indices)
    const mid = (t: number, c: number) => [0, 1, 2].reduce((s, k) => s + positions[indices[t * 3 + k] * 3 + c], 0) / 3
    const all = Array.from({ length: paint.triangles }, (_, t) => t)
    const parts = {
      part: (seed: number) => all.filter((t) => mid(t, 0) < 5 === mid(seed, 0) < 5),
      pockets: () => [],
      split: () => {
        throw new Error('no part here holds two colours')
      },
    }
    return { paint, field, parts, mid, top, n: paint.triangles }
  }

  function run(keep: boolean, alsoSpreading = false) {
    const { paint, field, parts, mid, top, n } = setup()
    const tie = nearestTriangle(paint, [2, 5, top])
    const seeds = [{ tri: tie, label: 1, keep }]
    if (alsoSpreading) seeds.push({ tri: nearestTriangle(paint, [1, 1, top]), label: 1, keep: false })
    const { given, kept } = paintSeedParts(paint, parts, seeds, 1, null)
    // The fur's pair paints just the triangle under it.
    given[nearestTriangle(paint, [19, 5, top])] = 2
    const open = new Uint8Array(n)
    for (let t = 0; t < n; t++) open[t] = given[t] === 0 ? 1 : 0
    const grown = given.slice()
    field.grow(grown, 1, open, null, kept)
    let reds = 0, past = 0
    for (let t = 0; t < n; t++)
      if (mid(t, 0) > 7 && mid(t, 2) > top - 0.2) {
        past++
        if (grown[t] === 1) reds++
      }
    return { share: reds / past, kept, given }
  }

  it('paints its part, but its colour spreads no further', () => {
    // Spreading, the tie's red takes the bare surface nearer to it.
    expect(run(false).share).toBeGreaterThan(0.2)
    const held = run(true)
    expect(held.share).toBe(0)
    // Its part is still painted, and marked kept.
    let painted = 0
    for (let t = 0; t < held.given.length; t++) if (held.given[t] === 1) {
      painted++
      expect(held.kept[t]).toBe(1)
    }
    expect(painted).toBeGreaterThan(0)
  })

  it('spreads where a pair of the same colour in the same part does not keep', () => {
    expect(run(true, true).share).toBeGreaterThan(0.2)
  })

  it('leaves no holes: bare surface closed in by kept parts takes their colours', () => {
    // A face, x 5–15, bare, between kept hair (x < 5) and a kept eye
    // (x > 15): no spreading colour reaches it.
    const { paint, field, mid, top, n } = setup()
    const given = new Int32Array(n)
    const kept = new Uint8Array(n)
    for (let t = 0; t < n; t++) {
      if (mid(t, 0) < 5) given[t] = 1
      else if (mid(t, 0) > 15) given[t] = 2
      else continue
      kept[t] = 1
    }
    const open = new Uint8Array(n)
    for (let t = 0; t < n; t++) open[t] = given[t] === 0 ? 1 : 0
    const labels = given.slice()
    field.spreadKeeping(labels, 1, open, null, null, kept)
    for (let t = 0; t < n; t++) if (mid(t, 2) > top - 0.2) expect(labels[t]).not.toBe(0)
    // And where a spreading colour does reach, it has the surface first.
    const spreading = given.slice()
    spreading[nearestTriangle(paint, [10, 5, top])] = 3
    const open2 = open.slice()
    open2[nearestTriangle(paint, [10, 5, top])] = 0
    field.spreadKeeping(spreading, 1, open2, null, null, kept)
    for (let t = 0; t < n; t++) if (open2[t] && mid(t, 2) > top - 0.2) expect(spreading[t]).toBe(3)
  })
})

describe('the model in parts', () => {
  it('numbers every triangle, a flat plate one part', () => {
    const { positions, indices } = plateMesh(4, 2, 20, 10, 2)
    const { of, count } = new SeamField(positions, indices).parts(1)
    expect(of.every((p) => p >= 0 && p < count)).toBe(true)
  })
})
