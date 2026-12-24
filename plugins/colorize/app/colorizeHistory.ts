// SPDX-License-Identifier: AGPL-3.0-only
// The paint's part in the undo history: each stroke of the brush, each fill,
// each click of Paint marked, Remove colour or Clear all, and each colour of
// the palette changed is one step.
//
// What a step keeps is the store's `saved` snapshot and the palette. The
// history captures every participant around every step anywhere in the app,
// so the capture is the same object until either changes — compared by
// identity, never walked — and a step costs what one snapshot of the paint
// does: a byte per triangle, its pieces shared with the snapshots beside it.

import { historyAction, registerHistory } from '../../../src/state/historyStore'
import type { Words } from '../../../src/i18n'
import type { Hex } from '../../../src/paint/palette'
import type { PaintSnapshot } from '../../../src/paint/trianglePaint'
import { useColorize, type PlateInks } from '../state/colorizeStore'
import { msg } from '../words'

/** What the history holds of the workspace. */
export interface ColorizeHistoryValue {
  paint: PaintSnapshot | null
  palette: readonly Hex[]
  /** How the palette stands to a plate's picture: it changes with it. */
  plate: PlateInks | null
}

let last: ColorizeHistoryValue | null = null

/** The paint and the palette as last committed — the same object for as long
 *  as neither changes. */
export function captureColorize(): ColorizeHistoryValue {
  const { saved, palette, plate } = useColorize.getState()
  if (!last || last.paint !== saved || last.palette !== palette || last.plate !== plate) last = { paint: saved, palette, plate }
  return last
}

/** What a snapshot weighs, for the history's budget: a byte per triangle,
 *  and a guess at each triangle cut into pieces. */
const weigh = (value: ColorizeHistoryValue): number => (value.paint ? value.paint.flat.length + value.paint.pieces.size * 512 : 0)

/** A step of the history named for the workspace: "Colourise: Fill". */
export const step = (action: Words): Words => msg('history.step', { area: msg('colorize.tab.label'), action })

/** Take colours out of the palette: what is painted in them takes the
 *  colour at `into`, or with null goes bare — as do the colours of a plate's
 *  picture painted in them, which are then left out — and the colours after
 *  them move down, their paint with them. */
function dropColours(gone: readonly number[], into: number | null): void {
  const s = useColorize.getState()
  // Where each place of the palette goes; −1 for nowhere.
  const down = (i: number) => i - gone.filter((g) => g < i).length
  const to = (i: number) => (!gone.includes(i) ? down(i) : into === null ? -1 : down(into))
  // Label k is palette[k − 1].
  s.paint?.relabel(Array.from({ length: s.palette.length + 1 }, (_, k) => (k === 0 ? 0 : to(k - 1) + 1)))
  const palette = s.palette.filter((_, i) => !gone.includes(i))
  useColorize.setState({
    palette,
    active: into === null ? Math.min(s.active, palette.length - 1) : down(into),
    plate: s.plate && { ...s.plate, of: s.plate.of.map((i) => (i < 0 ? i : to(i))) },
  })
  useColorize.getState().changed()
  // The new palette draws the paint again whole (useColorizePlugin).
  useColorize.getState().commit()
}

/** Take a colour out of the palette. One step of the history, the paint and
 *  the palette together. */
export function removeColour(index: number): void {
  const { palette } = useColorize.getState()
  if (index < 0 || index >= palette.length || palette.length <= 1) return
  historyAction(step(msg('colorize.history.removeColour')), () => dropColours([index], null))
}

/** Have what is painted in the colour at `index` — or in several — painted
 *  in the one at `into`, one colour from then on. One step of the history. */
export function joinColour(index: number | readonly number[], into: number): void {
  const { palette } = useColorize.getState()
  const gone = [...new Set([index].flat() as number[])].filter((i) => i !== into && palette[i])
  if (gone.length === 0 || !palette[into]) return
  historyAction(step(msg('colorize.history.joinColour')), () => dropColours(gone, into))
}

/** Finish a change made to the paint in place: one step of the history. */
export function commitPaint(action: Words): void {
  historyAction(step(action), () => useColorize.getState().commit())
}

export function registerColorizeHistory(): () => void {
  return registerHistory({
    sections: [
      {
        key: 'colorize',
        capture: captureColorize,
        apply: (value) => {
          const v = value as ColorizeHistoryValue
          useColorize.getState().restore(v.paint, v.palette, v.plate)
        },
        compare: 'identity',
        bytes: (value) => weigh(value as ColorizeHistoryValue),
      },
    ],
    actions: [
      {
        store: useColorize,
        label: msg('colorize.tab.label'),
        names: ['setColour', 'addColour'],
        labels: { setColour: msg('colorize.history.colour'), addColour: msg('colorize.history.addColour') },
      },
    ],
    // A stroke under way is changing the paint: no step moves it under the
    // brush.
    blocked: () => useColorize.getState().stroking,
  })
}
