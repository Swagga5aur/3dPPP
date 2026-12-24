// SPDX-License-Identifier: AGPL-3.0-only
// The palette, a click taking a colour in hand. A plate made from a picture
// has the picture's colours for its palette, so how many are found, which are
// one colour and which are left out are set here too, and paint the plate
// there and then (app/imagePlate.ts). So has a model opened from a coloured
// 3MF, once its colours are kept, its file's.

import { useEffect, useState } from 'react'
import { joinColour, removeColour } from '../app/colorizeHistory'
import { mostFileColours, partPlateColour, setPlateColours, takePlateColour, togglePlateLock } from '../app/imagePlate'
import { inkPlaces, isLocked } from '../core/heldInks'
import { MAX_COLOURS } from '../../../src/paint/palette'
import { PLATE_RANGE, useColorize } from '../state/colorizeStore'
import { useT } from '../useT'

/** Milliseconds a number typed waits for its next digit: the plate is painted
 *  again for 12, not for the 1 on the way there. */
const TYPING_MS = 450

/** `inFile`: how many colours the model's file has, where they are found in
 *  one rather than in a plate's picture. */
function PlateColoursField({ count, most, inFile, ready }: { count: number; most: number; inFile: number | null; ready: boolean }) {
  const t = useT()
  const [text, setText] = useState(String(count))
  useEffect(() => setText(String(count)), [count])
  useEffect(() => {
    if (!ready || text === '' || Number(text) === count) return
    const wait = setTimeout(() => {
      setPlateColours(Number(text))
      // A number out of range is shown as the one taken.
      const { plate } = useColorize.getState()
      setText(String(plate ? inkPlaces(plate).length : count))
    }, TYPING_MS)
    return () => clearTimeout(wait)
  }, [text, count, ready])
  return (
    <label className="field" title={inFile === null ? t('colorize.plate.colours.title') : t('colorize.file.colours.title')}>
      <span>{inFile === null ? t('colorize.plate.colours') : t('colorize.file.colours', { n: inFile })}</span>
      <input
        type="number" lang="en"
        min={PLATE_RANGE.colours.min}
        max={most}
        step={1}
        data-test="colorize-plate-colours"
        disabled={!ready}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text === '' && setText(String(count))}
      />
    </label>
  )
}

export function PaletteRow({ isPlate, ready }: { isPlate: boolean; ready: boolean }) {
  const t = useT()
  const palette = useColorize((s) => s.palette)
  const active = useColorize((s) => s.active)
  const none = useColorize((s) => s.tool !== 'mark' && s.erase)
  const setActive = useColorize((s) => s.setActive)
  const addColour = useColorize((s) => s.addColour)
  const inks = useColorize((s) => s.plate)
  const picture = useColorize((s) => s.platePicture)
  const file = useColorize((s) => (s.fileColours && s.plate?.picture === s.fileColours.key ? s.fileColours : null))
  const plate = inks && (file || (isPlate && inks.picture === picture?.key)) ? inks : null
  const outTitle = file ? t('colorize.file.out.title') : t('colorize.plate.out.title')
  // The colours clicked, to be joined into the one in hand; null while none
  // are being picked.
  const [picked, setPicked] = useState<readonly number[] | null>(null)
  const joining = picked !== null
  useEffect(() => setPicked(null), [palette, plate])

  /** The picture's colours painted in a colour of the palette. */
  const shades = (i: number) => (plate ? plate.colours.filter((_, c) => plate.of[c] === i) : [])
  const locked = (i: number) => plate !== null && isLocked(plate, i)
  const swatch = (hex: string, i: number) => (
    <button
      key={i}
      role={joining ? 'checkbox' : 'radio'}
      aria-checked={joining ? picked.includes(i) : i === active && !none}
      disabled={joining && i === active}
      className={'colorize-swatch' + (i === active && !none ? ' on' : '') + (picked?.includes(i) ? ' picked' : '') + (locked(i) ? ' locked' : '')}
      style={{ background: hex }}
      data-test={`colorize-swatch-${i}`}
      title={locked(i) ? t('colorize.plate.locked.title', { n: i + 1 }) : t('colorize.palette.swatch.title', { n: i + 1 })}
      onClick={() => {
        if (!picked) setActive(i)
        else setPicked(picked.includes(i) ? picked.filter((p) => p !== i) : [...picked, i])
      }}
    />
  )
  const out = plate ? plate.of.map((i, c) => (i < 0 ? c : -1)).filter((c) => c >= 0) : []

  return (
    <>
      {plate && <PlateColoursField count={inkPlaces(plate).length} most={file ? mostFileColours(file) : PLATE_RANGE.colours.max} inFile={file?.colours.length ?? null} ready={ready} />}
      <div className={'colorize-palette' + (joining ? ' joining' : '')} role={joining ? 'group' : 'radiogroup'} aria-label={t('colorize.palette.aria')}>
        {palette.map((hex, i) => {
          const joined = shades(i)
          if (joined.length < 2) return swatch(hex, i)
          return (
            <span key={i} className="colorize-group">
              {swatch(hex, i)}
              {joined.map((h) => (
                <span key={h} className="colorize-shade" style={{ background: h }} />
              ))}
            </span>
          )
        })}
        {plate && out.length > 0 && (
          <span className="colorize-group out">
            {out.map((c) => (
              <button
                key={c}
                className="colorize-swatch out"
                style={{ background: plate.colours[c] }}
                data-test={`colorize-plate-out-${c}`}
                disabled={!ready}
                title={outTitle}
                aria-label={outTitle}
                onClick={() => takePlateColour(c)}
              />
            ))}
          </span>
        )}
        <button
          className="colorize-palette-add"
          data-test="colorize-colour-add"
          disabled={joining || palette.length >= MAX_COLOURS}
          onClick={addColour}
          title={t('colorize.palette.add.title')}
          aria-label={t('colorize.palette.add.title')}
        >
          +
        </button>
        <button
          className="colorize-palette-add"
          data-test="colorize-colour-remove"
          disabled={joining || palette.length <= 1}
          onClick={() => removeColour(active)}
          title={t('colorize.palette.remove.title', { n: active + 1 })}
          aria-label={t('colorize.palette.remove.title', { n: active + 1 })}
        >
          −
        </button>
      </div>
      {plate && picked && (
        <div className="colorize-choice" data-test="colorize-plate-joining">
          <p>{t('colorize.plate.join.hint')}</p>
          <div className="toolrow">
            <button className="primary" data-test="colorize-plate-join-run" disabled={!ready || picked.length === 0} onClick={() => joinColour(picked, active)}>
              {t('colorize.plate.join.run', { n: picked.length + 1 })}
            </button>
            <button data-test="colorize-plate-join-cancel" onClick={() => setPicked(null)}>
              {t('colorize.project.cancel')}
            </button>
          </div>
        </div>
      )}
      {plate && !picked && (
          <div className="toolrow">
            <button
              data-test="colorize-plate-join"
              disabled={!ready || palette.length < 2}
              onClick={() => setPicked([])}
              title={t('colorize.plate.join.title')}
            >
              {t('colorize.plate.join')}
            </button>
            <button data-test="colorize-plate-part" disabled={!ready || shades(active).length < 2} onClick={() => partPlateColour(active)} title={t('colorize.plate.part.title')}>
              {t('colorize.plate.part')}
            </button>
            <button
              className={locked(active) ? 'on' : undefined}
              aria-pressed={locked(active)}
              data-test="colorize-plate-lock"
              disabled={!ready || !plate.of.includes(active)}
              onClick={() => togglePlateLock(active)}
              title={t('colorize.plate.lock.title')}
            >
              {t('colorize.plate.lock')}
            </button>
          </div>
      )}
    </>
  )
}
