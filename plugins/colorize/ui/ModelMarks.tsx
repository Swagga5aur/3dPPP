// SPDX-License-Identifier: AGPL-3.0-only
// What is placed on the model alone, under the pairs: the colour spots, each
// with the colour it paints, and the walls, drawn a few dots at a time
// (app/modelMarks.ts).

import { Fragment, useState } from 'react'
import { reachOf, useColorize } from '../state/colorizeStore'
import { editWall, finishWall, removeSpot, removeWall, setSpotColour, setSpotKeep, startWall, undoWallDot } from '../app/modelMarks'
import { useT } from '../useT'

export function ModelMarks({ ready, offered }: { ready: boolean; offered: { picture: string[]; palette: string[] } }) {
  const t = useT()
  const spots = useColorize((s) => s.projSpots)
  const walls = useColorize((s) => s.projWalls)
  const drawing = useColorize((s) => s.projWallDrawing)
  const from = useColorize((s) => (s.projWallDrawing ? s.projWallFrom : null))
  const [choosing, setChoosing] = useState<number | null>(null)
  const drawn = drawing ? walls[walls.length - 1]?.dots ?? [] : null
  const done = walls.filter((w, i) => w.dots.length >= 2 && !(drawing && i === walls.length - 1))

  const offer = (hex: string) => (
    <button
      key={hex}
      className={'colorize-swatch' + (choosing !== null && spots[choosing]?.colour === hex ? ' on' : '')}
      style={{ background: hex }}
      data-test={`colorize-spot-offer-${hex.slice(1)}`}
      title={t('colorize.spots.offer.title', { n: (choosing ?? 0) + 1, hex })}
      onClick={() => {
        if (choosing !== null) setSpotColour(choosing, hex)
        setChoosing(null)
      }}
    />
  )

  return (
    <>
      {spots.length > 0 && (
        <>
          <div className="hint">{t('colorize.spots.name')}</div>
          <ul className="colorize-pairs" data-test="colorize-spots">
            {spots.map((spot, i) => (
              <Fragment key={i}>
                <li {...reachOf('spot', i)}>
                  <span className="colorize-pair-dot inline colorize-spot-dot">{t('colorize.spots.mark', { n: i + 1 })}</span>
                  <button
                    className={'colorize-swatch colorize-pair-colour' + (spot.colour ? ' chosen' : ' out') + (spot.keep ? ' kept' : '') + (choosing === i ? ' on' : '')}
                    style={{ background: spot.colour ?? 'transparent' }}
                    data-test={`colorize-spot-colour-${i}`}
                    aria-expanded={choosing === i}
                    onClick={() => setChoosing(choosing === i ? null : i)}
                    title={
                      t(spot.colour ? 'colorize.spots.colour.title' : 'colorize.spots.colour.none.title', { n: i + 1 }) +
                      (spot.keep ? '\n' + t('colorize.keep.on.title') : '')
                    }
                  />
                  <button
                    onClick={() => {
                      setChoosing(null)
                      removeSpot(i)
                    }}
                    title={t('colorize.spots.remove.title', { n: i + 1 })}
                  >
                    {t('colorize.project.pair.remove')}
                  </button>
                </li>
                {/* The colours to choose from, right under the spot. */}
                {choosing === i && (
                  <li className="colorize-choice colorize-pair-chooser" data-test="colorize-spot-chooser" {...reachOf('spot', i)}>
                    <div className="hint">{t('colorize.spots.chooser', { n: i + 1 })}</div>
                    <label className="checkrow" title={t('colorize.keep.title')}>
                      <input type="checkbox" data-test="colorize-spot-keep" checked={spot.keep === true} onChange={(e) => setSpotKeep(i, e.target.checked)} />
                      <span>{t('colorize.keep')}</span>
                    </label>
                    {offered.picture.length > 0 && (
                      <>
                        <div className="hint">{t('colorize.pairColour.fromPicture')}</div>
                        <div className="colorize-groups">{offered.picture.map(offer)}</div>
                      </>
                    )}
                    {offered.palette.length > 0 && (
                      <>
                        <div className="hint">{t('colorize.pairColour.fromPalette')}</div>
                        <div className="colorize-groups">{offered.palette.map(offer)}</div>
                      </>
                    )}
                    <div className="toolrow">
                      <button data-test="colorize-spot-colour-close" onClick={() => setChoosing(null)}>
                        {t('colorize.pairColour.close')}
                      </button>
                    </div>
                  </li>
                )}
              </Fragment>
            ))}
          </ul>
        </>
      )}

      {drawn ? (
        <>
          <p className="hint" data-test="colorize-wall-step">
            {drawn.length === 0 ? t('colorize.walls.hint.first') : t('colorize.walls.hint.more', { n: drawn.length })}
          </p>
          <div className="toolrow">
            <button data-test="colorize-wall-undo" disabled={drawn.length === 0} onClick={undoWallDot}>
              {t('colorize.walls.undo')}
            </button>
            {/* The one way to finish: a wall left open let the colours round
                its ends. With fewer than two dots it goes, as no wall. */}
            <button className="primary" data-test="colorize-wall-ring" onClick={finishWall} title={t('colorize.walls.ring.title')}>
              {t('colorize.walls.ring')}
            </button>
          </div>
        </>
      ) : (
        <div className="toolrow">
          <button data-test="colorize-wall-draw" disabled={!ready} onClick={startWall} title={t('colorize.walls.draw.title')}>
            {t('colorize.walls.draw')}
          </button>
        </div>
      )}
      {done.length > 0 && (
        <ul className="colorize-pairs" data-test="colorize-walls">
          {done.map((w) => {
            // Numbered as it stands once drawing is done: the wall being
            // edited keeps its number, and those after it theirs.
            const at = walls.indexOf(w)
            const n = from !== null && at >= from ? at + 2 : at + 1
            return (
              <li key={at}>
                <span className="colorize-wall-name">{t('colorize.walls.item', { i: n, n: w.dots.length })}</span>
                <button data-test={`colorize-wall-edit-${at}`} onClick={() => editWall(n - 1)} title={t('colorize.walls.edit.title', { n })}>
                  {t('colorize.walls.edit')}
                </button>
                <button onClick={() => removeWall(at)} title={t('colorize.walls.remove.title', { n })}>
                  {t('colorize.project.pair.remove')}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
