// SPDX-License-Identifier: AGPL-3.0-only
// The bare surface given the nearest colour, across the surface; and a
// picture laid only onto an area.
import { describe, expect, it } from 'vitest'
import { spreadColours } from '../../../src/paint/spread'
import { PictureSampler, plateMesh } from '../core/imagePlate'
import { DepthBuffer, fitPicture, projectPicture, ViewPlane } from '../core/pictureMapping'
import { TrianglePaint } from '../../../src/paint/trianglePaint'

/** A 4 × 1 plate, 40 wide: its triangles with the middle's x and z. */
function plate() {
  const { positions, indices } = plateMesh(4, 1, 40, 10, 2)
  const paint = new TrianglePaint(positions, indices)
  const at = (t: number) => {
    const c = [0, 1, 2].map((k) => indices[t * 3 + k] * 3)
    return { x: c.reduce((s, v) => s + positions[v], 0) / 3, z: c.reduce((s, v) => s + positions[v + 2], 0) / 3 }
  }
  return { paint, at }
}

describe('the bare surface filled from its neighbours', () => {
  it('carries each colour round to the bare surface nearest it', () => {
    const { paint, at } = plate()
    // The top's far left red (1), far right blue (2); the rest bare.
    for (let t = 0; t < paint.triangles; t++) {
      const { x, z } = at(t)
      if (z > 1.9 && x < 10) paint.setTriangles([t], 1)
      if (z > 1.9 && x > 30) paint.setTriangles([t], 2)
    }
    spreadColours(paint)
    for (let t = 0; t < paint.triangles; t++) {
      const { x } = at(t)
      expect(paint.node(t)).not.toBe(0)
      // Well to either side of the middle, the nearer colour.
      if (x < 15) expect(paint.node(t)).toBe(1)
      if (x > 25) expect(paint.node(t)).toBe(2)
    }
  })

  it('keeps to the area given, and fills the bare pieces of a cut triangle', () => {
    const { paint, at } = plate()
    paint.setNode(0, [3, 0, 0, 3])
    const only = new Uint8Array(paint.triangles)
    for (let t = 0; t < paint.triangles; t++) if (at(t).x < 20) only[t] = 1
    only[0] = 1
    spreadColours(paint, only)
    expect(paint.node(0)).toBe(3)
    for (let t = 0; t < paint.triangles; t++) expect(paint.node(t)).toBe(only[t] ? 3 : 0)
  })

  it('leaves alone a model with nothing painted', () => {
    const { paint } = plate()
    expect(spreadColours(paint)).toEqual([])
  })
})

describe('a picture laid only onto an area', () => {
  it('paints the area, and nothing else', () => {
    const { paint, at } = plate()
    const view = new ViewPlane({ dir: [0, 0, -1], up: [0, 1, 0] })
    const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, view)
    const red = new Uint8Array(4).fill(255)
    red[1] = red[2] = 0
    const only = new Uint8Array(paint.triangles)
    for (let t = 0; t < paint.triangles; t++) if (at(t).x < 10) only[t] = 1
    projectPicture(paint, { view, toPicture: fitPicture([], depth.box, 1, 1), sampler: new PictureSampler(red, 1, 1, ['#ff0000']), labels: [0, 1], depth, only })
    for (let t = 0; t < paint.triangles; t++) {
      const { x, z } = at(t)
      expect(paint.node(t)).toBe(x < 10 && z > 1.9 ? 1 : 0)
    }
  })
})
