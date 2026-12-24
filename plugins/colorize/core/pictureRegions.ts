// SPDX-License-Identifier: AGPL-3.0-only
// The patches of a picture: each pixel's colour brought down to the palette
// it is read in, and the patch a click lands in — the pixels of the same
// colour joined to it, edge to edge — to show which stretch of the picture
// a colour is taken from (app/pictureProjection.ts, pickRegion).

import type { Hex } from '../../../src/paint/palette'
import { PictureSampler } from './imagePlate'

/** Each pixel's label in the palette, from 1; 0 for see-through. */
export function pixelLabels(rgba: Uint8Array | Uint8ClampedArray, cols: number, rows: number, palette: readonly Hex[]): Uint8Array {
  const sampler = new PictureSampler(rgba, cols, rows, palette)
  const out = new Uint8Array(cols * rows)
  // At a pixel's middle the sampler reads that pixel alone.
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out[j * cols + i] = sampler.labelAt((i + 0.5) / cols, (j + 0.5) / rows)
  return out
}

/** Colours this near the backdrop's, weighed as the eye weighs them, are
 *  the backdrop still: JPEG noise, a soft shadow on it. Some 25 steps in
 *  each of red, green and blue. */
const BACKDROP_NEAR = 9 * 25 ** 2

const seen = (a: ArrayLike<number>, o: number, b: readonly number[]) =>
  2 * (a[o] - b[0]) ** 2 + 4 * (a[o + 1] - b[1]) ** 2 + 3 * (a[o + 2] - b[2]) ** 2

/** The picture with its plain backdrop made see-through: the colour at all
 *  four corners, if they agree, where it reaches in from the picture's
 *  edges — and only there. The same colour inside the figure, closed in by
 *  it, stays: white teeth and eyes in front of a white backdrop. A copy, and
 *  the backdrop's colour; null for a picture with no plain backdrop, or one
 *  see-through at its corners already. */
export function cutBackdrop(
  rgba: Uint8Array | Uint8ClampedArray,
  cols: number,
  rows: number,
): { rgba: Uint8ClampedArray; colour: [number, number, number]; pixels: number } | null {
  const corners = [0, cols - 1, (rows - 1) * cols, rows * cols - 1].map((p) => p * 4)
  if (corners.some((o) => rgba[o + 3] < 128)) return null
  const colour = [0, 1, 2].map((k) => Math.round(corners.reduce((s, o) => s + rgba[o + k], 0) / 4)) as [number, number, number]
  if (corners.some((o) => seen(rgba, o, colour) > BACKDROP_NEAR / 4)) return null
  const out = Uint8ClampedArray.from(rgba)
  const n = cols * rows
  const stack = new Int32Array(n)
  const done = new Uint8Array(n)
  let top = 0, pixels = 0
  const visit = (p: number) => {
    if (done[p]) return
    done[p] = 1
    if (rgba[p * 4 + 3] < 128 || seen(rgba, p * 4, colour) > BACKDROP_NEAR) return
    stack[top++] = p
  }
  for (let i = 0; i < cols; i++) visit(i), visit((rows - 1) * cols + i)
  for (let j = 0; j < rows; j++) visit(j * cols), visit(j * cols + cols - 1)
  while (top > 0) {
    const p = stack[--top]
    out[p * 4 + 3] = 0
    pixels++
    const i = p % cols
    if (i > 0) visit(p - 1)
    if (i < cols - 1) visit(p + 1)
    if (p >= cols) visit(p - cols)
    if (p + cols < n) visit(p + cols)
  }
  return { rgba: out, colour, pixels }
}

/** The picture's areas as its pairs paint them: each pixel goes with the
 *  sample — a pair's look at its spot — it looks likest, and takes the
 *  label of the colour that pair paints; 0 for see-through, or a sample
 *  labelled 0 (a colour left out). Lit fur looks likest a pair set on lit
 *  fur and goes with the fur, though the same pink on the belly, likest the
 *  belly's pair, goes with the skin: a colour alone cannot tell them apart.
 *  Read every `step` pixels, a grid as coarse as the areas need. */
export function pairAreas(
  rgba: Uint8Array | Uint8ClampedArray,
  cols: number,
  rows: number,
  samples: readonly { rgb: readonly [number, number, number]; label: number }[],
  step = 1,
): { labels: Uint8Array; cols: number; rows: number } {
  const gc = Math.max(1, Math.ceil(cols / step)), gr = Math.max(1, Math.ceil(rows / step))
  const labels = new Uint8Array(gc * gr)
  if (samples.length === 0) return { labels, cols: gc, rows: gr }
  for (let j = 0; j < gr; j++)
    for (let i = 0; i < gc; i++) {
      const o = (Math.min(rows - 1, j * step) * cols + Math.min(cols - 1, i * step)) * 4
      if (rgba[o + 3] < 128) continue
      let best = 0, bestD = Infinity
      for (const s of samples) {
        const d = seen(rgba, o, s.rgb)
        if (d < bestD) [bestD, best] = [d, s.label]
      }
      labels[j * gc + i] = best
    }
  return { labels, cols: gc, rows: gr }
}

/** Every patch of the picture at once: each pixel's patch, numbered from 0
 *  (−1 for see-through, label 0), each patch's pixel count, and how many
 *  pixels are not see-through — the figure. */
export function picturePatches(labels: Uint8Array, cols: number, rows: number): { of: Int32Array; sizes: number[]; figure: number } {
  const of = new Int32Array(cols * rows).fill(-1)
  const sizes: number[] = []
  const stack = new Int32Array(cols * rows)
  let figure = 0
  for (let start = 0; start < of.length; start++) {
    if (of[start] >= 0 || labels[start] === 0) continue
    const id = sizes.length
    const label = labels[start]
    let top = 0, pixels = 0
    stack[top++] = start
    of[start] = id
    while (top > 0) {
      const o = stack[--top]
      pixels++
      const i = o % cols
      if (i > 0 && of[o - 1] < 0 && labels[o - 1] === label) (of[o - 1] = id), (stack[top++] = o - 1)
      if (i < cols - 1 && of[o + 1] < 0 && labels[o + 1] === label) (of[o + 1] = id), (stack[top++] = o + 1)
      if (o >= cols && of[o - cols] < 0 && labels[o - cols] === label) (of[o - cols] = id), (stack[top++] = o - cols)
      if (o + cols < of.length && of[o + cols] < 0 && labels[o + cols] === label) (of[o + cols] = id), (stack[top++] = o + cols)
    }
    sizes.push(pixels)
    figure += pixels
  }
  return { of, sizes, figure }
}

/** How much of the figure the patch of colour at (u, v) — shares of the
 *  picture's width and height — covers, 0 to 1. Read round the spot, not
 *  at its one pixel, which may be a stray one at an edge: the colour most
 *  of the pixels within `reach` wear, and the largest patch of it there. */
export function patchShareAt(
  patches: { of: Int32Array; sizes: number[]; figure: number },
  labels: Uint8Array,
  cols: number,
  rows: number,
  u: number,
  v: number,
  reach = Math.max(2, Math.round(0.006 * Math.max(cols, rows))),
): number {
  if (patches.figure === 0) return 0
  const ci = Math.min(cols - 1, Math.max(0, Math.floor(u * cols)))
  const cj = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)))
  const count = new Map<number, number>()
  const near: number[] = []
  for (let j = Math.max(0, cj - reach); j <= Math.min(rows - 1, cj + reach); j++)
    for (let i = Math.max(0, ci - reach); i <= Math.min(cols - 1, ci + reach); i++) {
      const o = j * cols + i
      if (labels[o] === 0) continue
      count.set(labels[o], (count.get(labels[o]) ?? 0) + 1)
      near.push(o)
    }
  let most = 0, best = 0
  for (const [label, n] of count) if (n > best) [best, most] = [n, label]
  if (most === 0) return 0
  let largest = 0
  for (const o of near) if (labels[o] === most) largest = Math.max(largest, patches.sizes[patches.of[o]])
  return largest / patches.figure
}

/** The patch the pixel (x, y) lies in: a mask, 1 for each of its pixels,
 *  its label and its pixel count; null for a see-through pixel or one off
 *  the picture. */
export function pictureRegion(
  labels: Uint8Array,
  cols: number,
  rows: number,
  x: number,
  y: number,
): { mask: Uint8Array; label: number; pixels: number } | null {
  const i0 = Math.floor(x), j0 = Math.floor(y)
  if (i0 < 0 || j0 < 0 || i0 >= cols || j0 >= rows) return null
  const label = labels[j0 * cols + i0]
  if (label === 0) return null
  const mask = new Uint8Array(cols * rows)
  const stack = new Int32Array(cols * rows)
  let top = 0, pixels = 0
  stack[top++] = j0 * cols + i0
  mask[j0 * cols + i0] = 1
  while (top > 0) {
    const o = stack[--top]
    pixels++
    const i = o % cols, j = (o - i) / cols
    const visit = (n: number) => {
      if (mask[n] === 0 && labels[n] === label) {
        mask[n] = 1
        stack[top++] = n
      }
    }
    if (i > 0) visit(o - 1)
    if (i < cols - 1) visit(o + 1)
    if (j > 0) visit(o - cols)
    if (j < rows - 1) visit(o + cols)
  }
  return { mask, label, pixels }
}
