// SPDX-License-Identifier: AGPL-3.0-only
// Colours one part of the app has painted on the scan, lent to the others: a
// workspace that paints offers the painted scan here under a source id of its
// own, and offers it again whenever the paint changes; a workspace that makes
// something of the scan — cuts it into pieces, say — asks for it and carries
// the colours along, without either knowing the other. The app itself paints
// nothing. Like the solids of solids.ts, the mesh is made only when asked for.

import { create } from 'zustand'

/** The scan as painted: every triangle with a colour. The triangles may be
 *  finer than the scan's own where the paint cut them, but the mesh is
 *  closed wherever the scan is. */
export interface PaintedSurface {
  /** xyz per vertex, in the frame the scan is shown in. */
  positions: Float32Array
  indices: Uint32Array
  /** Each triangle's colour: 0 bare, k the palette's k-th colour. */
  labels: Uint8Array
}

export interface OfferedPaint {
  /** Who offers it, as a person reads it: the workspace's name. */
  source: string
  /** Changes whenever the paint or the palette does. */
  version: number
  /** The colours the labels name, `#rrggbb`: label k is palette[k − 1]. */
  palette: readonly string[]
  /** The colour of a bare triangle. */
  bare: string
  /** The surface is not the scan's own shape but another made of it — posed,
   *  say: it was put on offer to be used in the scan's place, so it goes
   *  before the paint it was made from. */
  reshaped?: boolean
  /** The painted scan, made when asked for. */
  surface(): PaintedSurface
}

interface PaintState {
  bySource: Readonly<Record<string, OfferedPaint>>
}

export const useSurfacePaint = create<PaintState>(() => ({ bySource: {} }))

/** Offer the painted scan under `source`, in place of what it offered
 *  before; null takes the offer away. */
export function offerPaint(source: string, paint: OfferedPaint | null): void {
  useSurfacePaint.setState((s) => {
    const bySource = { ...s.bySource }
    if (paint) bySource[source] = paint
    else delete bySource[source]
    return { bySource }
  })
}

/** The paint on offer — a reshaped surface before any other, else the first
 *  source's, when more than one offers. */
export function offeredPaint(bySource: PaintState['bySource'] = useSurfacePaint.getState().bySource): OfferedPaint | null {
  const offers = Object.keys(bySource)
    .sort()
    .map((k) => bySource[k])
  return offers.find((o) => o.reshaped) ?? offers[0] ?? null
}
