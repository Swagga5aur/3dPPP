// SPDX-License-Identifier: AGPL-3.0-only
// The colours a scan is painted in: a palette of `#rrggbb`, which a painted
// piece names by its place in it — 0 for bare, k for colour k − 1 — so that
// changing a colour recolours everything painted with it.

/** A colour as `#rrggbb`. */
export type Hex = string

/** The palette a session opens with: eight colours told apart at a glance,
 *  none of them the grey of the bare scan. */
export const DEFAULT_PALETTE: readonly Hex[] = ['#e15759', '#f28e2b', '#edc948', '#59a14f', '#76b7b2', '#4e79a7', '#b07aa1', '#ff9da7']

/** The most colours a palette holds: a label is one byte, and 0 is bare. */
export const MAX_COLOURS = 255

/** `#rrggbb` as three bytes; anything else is null. */
export function hexToRgb(hex: Hex): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
