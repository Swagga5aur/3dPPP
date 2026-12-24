// SPDX-License-Identifier: AGPL-3.0-only
// The palette over a press held on the model while spots or pairs are placed
// (viewer/holdPress.ts): dragged onto and let go on a colour, a colour spot is
// set where the press was, in that colour.
//
// It takes no pointer events. The button is down on the canvas throughout,
// and a finger's events stay the canvas's wherever it goes, so which colour
// the pointer is on is worked out from where it is.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useColorize } from '../state/colorizeStore'
import { placeSpotPalette, SPOT_CELL, SPOT_PAD, spotColourAt } from '../core/spotPalette'
import { useT } from '../useT'

const windowSize = () => ({ w: window.innerWidth, h: window.innerHeight })

/** The palette's colour at a client point while it is up; −1 off them all. */
export function heldColourAt(x: number, y: number): number {
  const { projSpotHold: hold, palette } = useColorize.getState()
  return hold ? spotColourAt(placeSpotPalette(hold, palette.length, windowSize()), palette.length, x, y) : -1
}

export function SpotPalette() {
  const t = useT()
  const hold = useColorize((s) => s.projSpotHold)
  const palette = useColorize((s) => s.palette)
  const active = useColorize((s) => s.active)
  const [over, setOver] = useState(-1)
  useEffect(() => {
    setOver(-1)
    if (!hold) return
    const move = (e: PointerEvent) => setOver(heldColourAt(e.clientX, e.clientY))
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [hold])
  if (!hold) return null
  const box = placeSpotPalette(hold, palette.length, windowSize())
  return createPortal(
    <>
      <span className="colorize-hold-at" style={{ left: hold.x, top: hold.y, background: palette[over] ?? 'transparent' }} />
      <div
        className="colorize-hold"
        role="listbox"
        aria-label={t('colorize.palette.aria')}
        data-test="colorize-hold-palette"
        style={{ left: box.left, top: box.top, padding: SPOT_PAD, gridTemplateColumns: `repeat(${box.cols}, ${SPOT_CELL}px)`, gridAutoRows: SPOT_CELL }}
      >
        {palette.map((hex, i) => (
          <span
            key={i}
            role="option"
            aria-selected={i === over}
            className={'colorize-hold-colour' + (i === over ? ' over' : '') + (i === active ? ' on' : '')}
            data-test={`colorize-hold-colour-${i}`}
            style={{ background: hex }}
          />
        ))}
      </div>
    </>,
    document.body,
  )
}
