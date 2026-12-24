// SPDX-License-Identifier: AGPL-3.0-only
// Another number of colours found in a picture or a coloured file, with those
// settled by hand held as they are: shades joined into one, colours locked,
// and colours left out. Only what the others cover is gathered anew.

import { colourDistance, gatherColours } from './imagePlate'
import type { Hex } from '../../../src/paint/palette'

/** The different colours of a picture or a file (0xRRGGBB), and how much of
 *  it each covers. */
export interface ColourSource {
  rgb: readonly number[]
  weights: readonly number[]
}

/** The colours found in a source, and how a palette stands to them. */
export interface Inks {
  colours: readonly Hex[]
  /** The place in the palette each is painted in; −1 for one left out. */
  of: readonly number[]
  /** Those locked, by their place in `colours`. */
  locked?: readonly number[]
  /** The one each colour of the source goes with; absent, the nearest. */
  at?: Int32Array
  /** 1 for each colour of the source that goes with a held one only for want
   *  of room, and is gathered on its own again once there is some. */
  loose?: Uint8Array
}

export interface Regathered extends Inks {
  /** The colours of the palette that are the source's, held ones first. */
  palette: Hex[]
  /** Where each held place of the palette went. */
  placeOf: Map<number, number>
  at: Int32Array
}

/** The places of the palette painted from the source. */
export const inkPlaces = (inks: Inks): number[] => [...new Set(inks.of.filter((i) => i >= 0))].sort((a, b) => a - b)

export const isLocked = (inks: Inks, place: number): boolean => inks.locked?.some((c) => inks.of[c] === place) ?? false

/** The places held when another number is asked for: locked, or several
 *  colours joined. */
export const heldPlaces = (inks: Inks): number[] => inkPlaces(inks).filter((p) => isLocked(inks, p) || inks.of.filter((i) => i === p).length > 1)

/** The nearest colour of `to`, by place, for each of the source's. */
function nearest(rgb: readonly number[], to: readonly Hex[], among: readonly number[]): Int32Array {
  const c = to.map((h) => parseInt(h.slice(1), 16))
  return Int32Array.from(rgb, (s) => {
    let best = among[0] ?? -1, bestD = Infinity
    for (const i of among) {
      const d = colourDistance((s >> 16) & 255, (s >> 8) & 255, s & 255, (c[i] >> 16) & 255, (c[i] >> 8) & 255, c[i] & 255)
      if (d < bestD) [best, bestD] = [i, d]
    }
    return best
  })
}

/** The source found in `count` colours, the held ones among them. Never
 *  fewer than are held; with no room beside them, what the others covered
 *  goes to the nearest held. */
export function regather(source: ColourSource, inks: Inks, palette: readonly Hex[], count: number): Regathered {
  const places = heldPlaces(inks)
  const held = inks.colours.map((_, c) => c).filter((c) => inks.of[c] < 0 || places.includes(inks.of[c]))
  const at = inks.at ?? nearest(source.rgb, inks.colours, inks.colours.map((_, c) => c))
  const seat = new Map(held.map((c, i) => [c, i]))
  const free: number[] = []
  at.forEach((c, s) => {
    if (!seat.has(c) || inks.loose?.[s]) free.push(s)
  })
  const room = Math.max(count - places.length, places.length > 0 ? 0 : 1)
  const found = room > 0 ? gatherColours(free.map((s) => source.rgb[s]), free.map((s) => source.weights[s]), room) : null
  const placeOf = new Map(places.map((p, i) => [p, i]))
  const colours = [...held.map((c) => inks.colours[c]), ...(found?.palette ?? [])]
  const of = [...held.map((c) => (inks.of[c] < 0 ? -1 : placeOf.get(inks.of[c])!)), ...(found?.palette ?? []).map((_, i) => places.length + i)]
  const loose = new Uint8Array(at.length)
  const next = at.map((c) => seat.get(c) ?? -1)
  if (found) free.forEach((s, i) => (next[s] = held.length + found.labelOf[i] - 1))
  else {
    const painted = of.map((_, c) => c).filter((c) => of[c] >= 0)
    const near = nearest(free.map((s) => source.rgb[s]), colours, painted)
    free.forEach((s, i) => {
      next[s] = near[i]
      loose[s] = 1
    })
  }
  return {
    colours,
    of,
    locked: (inks.locked ?? []).filter((c) => seat.has(c)).map((c) => seat.get(c)!),
    at: next,
    loose,
    palette: [...places.map((p) => palette[p]), ...(found?.palette ?? [])],
    placeOf,
  }
}
