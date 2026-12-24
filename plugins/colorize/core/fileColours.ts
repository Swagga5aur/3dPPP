// SPDX-License-Identifier: AGPL-3.0-only
// The colours a coloured 3MF came in, kept beside the paint: which of them
// each of the scan's triangles wore in the file. From them the model is
// painted in as many colours as there are filaments to print it in, and
// again in another number, without opening the file again.

import type { ColourSource, Inks } from './heldInks'
import { gatherColours, nearestColour } from './imagePlate'
import type { Hex } from '../../../src/paint/palette'
import type { PaintNode, TrianglePaint } from '../../../src/paint/trianglePaint'

export interface FileColours {
  /** Tells it from the pictures and the files before it. */
  key: string
  /** Its different colours, the one covering most first. */
  colours: Hex[]
  /** The surface each covers. */
  areas: number[]
  /** Each triangle's place in `colours`; −1 for one with none. */
  of: Int32Array
}

const hexOf = (rgb: number): Hex => '#' + (rgb | (1 << 24)).toString(16).slice(1)

/** The colours of a scan's triangles (0xRRGGBB, −1 for none), or null when
 *  none has any. */
export function fileColours(key: string, rgb: Int32Array, positions: Float32Array, indices: Uint32Array): FileColours | null {
  const areaOf = new Map<number, number>()
  for (let t = 0; t < rgb.length; t++) {
    if (rgb[t] < 0) continue
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    areaOf.set(rgb[t], (areaOf.get(rgb[t]) ?? 0) + area)
  }
  if (areaOf.size === 0) return null
  const order = [...areaOf.keys()].sort((a, b) => areaOf.get(b)! - areaOf.get(a)! || a - b)
  const place = new Map(order.map((c, i) => [c, i]))
  return { key, colours: order.map(hexOf), areas: order.map((c) => areaOf.get(c)!), of: rgb.map((c) => (c < 0 ? -1 : place.get(c)!)) }
}

/** The file's colours, to be gathered into fewer. */
export function fileSource(file: FileColours): ColourSource {
  // A colour only on slivers still counts for something, or it would have
  // no place even where there is room for every one.
  const least = Math.max(...file.areas) * 1e-9 || 1
  return { rgb: file.colours.map((h) => parseInt(h.slice(1), 16)), weights: file.areas.map((a) => Math.max(a, least)) }
}

/** The file's colours brought down to `count`, the most common first. With
 *  as many as it has, they are its own. */
export function suggestColours(file: FileColours, count: number): Hex[] {
  const { rgb, weights } = fileSource(file)
  return gatherColours(rgb, weights, count).palette
}

/** What the file's colours are painted as: those found in it, and the one
 *  each of the file's goes with, the nearest unless said. */
type Found = Pick<Inks, 'colours' | 'at'>

/** The label of each triangle painted from the file: `labels` what each of the colours found is painted as, 0 for one
 *  left out. −1 where the file has no colour. */
function labelsOf(file: FileColours, found: Found, labels: readonly number[]): Int32Array {
  const near = file.colours.map((h, i) => labels[found.at ? found.at[i] : nearestColour(h, found.colours)] ?? 0)
  return file.of.map((c) => (c < 0 ? -1 : near[c]))
}

/** Paint the model from its file's colours. With `from`, only what wears
 *  that label now, and only where the file's colour has one to give; with
 *  `keep`, not the triangles marked in it. */
export function layFileColours(
  paint: TrianglePaint,
  file: FileColours,
  found: Found,
  labels: readonly number[],
  { from, keep }: { from?: number; keep?: Uint8Array } = {},
): void {
  const want = labelsOf(file, found, labels)
  const over = (now: PaintNode, label: number): PaintNode => (typeof now === 'number' ? (now === from ? label : now) : now.map((n) => over(n, label)))
  for (let t = 0; t < paint.triangles; t++) {
    const label = want[t]
    if (label < 0 || keep?.[t]) continue
    if (from === undefined) paint.setNode(t, label)
    else if (label > 0) paint.setNode(t, over(paint.node(t), label))
  }
}

/** The triangles that wear another colour than the file's gives them:
 *  painted by hand since. */
export function paintedByHand(paint: TrianglePaint, file: FileColours, found: Found, labels: readonly number[]): Uint8Array {
  const want = labelsOf(file, found, labels)
  const out = new Uint8Array(paint.triangles)
  for (let t = 0; t < out.length; t++) if (paint.node(t) !== Math.max(0, want[t])) out[t] = 1
  return out
}
