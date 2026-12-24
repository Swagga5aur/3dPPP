// SPDX-License-Identifier: AGPL-3.0-only
// Where the palette over a held press goes, and which of its colours a point
// is on — all in pixels of the window.

/** Each colour's square; the squares touch, so there is no gap to miss in. */
export const SPOT_CELL = 36
export const SPOT_PAD = 6
/** Clear of the press by this much: more than a press may wander and still
 *  be a click, so letting go where it was made is never on a colour. */
const CLEAR = 18
/** Kept this far inside the window. */
const EDGE = 8
/** One row up to this many; past it the rows grow with the palette. */
const ROW = 8

export interface SpotPaletteBox {
  left: number
  top: number
  cols: number
}

/** The palette of `count` colours, centred above the press — or below it,
 *  where there is no room above. */
export function placeSpotPalette(at: { x: number; y: number }, count: number, window: { w: number; h: number }): SpotPaletteBox {
  const fits = Math.max(1, Math.floor((window.w - 2 * (EDGE + SPOT_PAD)) / SPOT_CELL))
  const cols = Math.max(1, Math.min(count, fits, Math.max(ROW, Math.ceil(Math.sqrt(count * 2)))))
  const width = cols * SPOT_CELL + 2 * SPOT_PAD
  const height = Math.ceil(count / cols) * SPOT_CELL + 2 * SPOT_PAD
  const above = at.y - CLEAR - height
  return {
    left: Math.max(EDGE, Math.min(window.w - EDGE - width, at.x - width / 2)),
    top: above >= EDGE ? above : at.y + CLEAR,
    cols,
  }
}

/** The colour at (x, y), by its place in the palette; −1 for none. */
export function spotColourAt(box: SpotPaletteBox, count: number, x: number, y: number): number {
  const col = Math.floor((x - box.left - SPOT_PAD) / SPOT_CELL)
  const row = Math.floor((y - box.top - SPOT_PAD) / SPOT_CELL)
  if (col < 0 || col >= box.cols || row < 0) return -1
  const i = row * box.cols + col
  return i < count ? i : -1
}
