// SPDX-License-Identifier: AGPL-3.0-only
// A picture of the model, if there is one: the picture shown, with each
// pair's spot on it; the pairs, picked on the picture and then on the model;
// the direction taken from the view (app/pictureProjection.ts). Then, with
// or without a picture, the colour spots and walls, and painting the parts
// at them and at the pairs.

import { Fragment, useEffect, useRef, useState } from 'react'
import { InfoDot } from '../../../src/ui/InfoDot'
import { PAIR_COLOURS, PROJECTION_RANGE, reachOf, useColorize } from '../state/colorizeStore'
import {
  cancelPair,
  clearPairs,
  closeProjectionPicture,
  colourGroups,
  completePairs,
  joinColours,
  leaveOutColours,
  splitColours,
  openProjectionPicture,
  pairColours,
  pairKeeps,
  pairView,
  paletteFromPicture,
  removePair,
  setPairColour,
  setPairKeep,
  showSheet,
  setRegionPick,
  startPair,
} from '../app/pictureProjection'
import { VIEW_PAIRS_MIN } from '../core/pictureView'
import { useT } from '../useT'

/** Pairs missing the direction worked out by more than this share of the
 *  picture's diagonal, on average, fit it only roughly. */
const ROUGH_FIT = 0.03
import { PictureLayers, PictureWindow, pickOnPicture, usePicturePicking } from './PictureZoom'
import { ColourGroupsList } from './ColourGroupsList'
import { ModelMarks } from './ModelMarks'
import { startSpots, stopSpots } from '../app/modelMarks'

/** The picture's colours as they are taken, and into the palette. */
function PictureColours() {
  const t = useT()
  // Read again whenever what they are read from changes.
  useColorize((s) => s.projPicture)
  useColorize((s) => s.projColours)
  const usePalette = useColorize((s) => s.projUsePalette)
  useColorize((s) => s.palette)
  useColorize((s) => s.projGroups)
  const groups = colourGroups()
  if (!groups) return null
  const none = groups.of.every((g) => g < 0)
  return (
    <ColourGroupsList groups={groups} onJoin={joinColours} onSplit={splitColours} onLeaveOut={leaveOutColours}>
      {usePalette ? (
        <p className="hint">{t('colorize.toPalette.using')}</p>
      ) : (
        <div className="toolrow">
          <button data-test="colorize-to-palette-add" disabled={none} onClick={() => paletteFromPicture('add')} title={t('colorize.toPalette.add.title')}>
            {t('colorize.toPalette.add')}
          </button>
          <button data-test="colorize-to-palette-replace" disabled={none} onClick={() => paletteFromPicture('replace')} title={t('colorize.toPalette.replace.title')}>
            {t('colorize.toPalette.replace')}
          </button>
        </div>
      )}
    </ColourGroupsList>
  )
}

export function ProjectionGroup({
  ready,
  onTakeView,
  onPairParts,
}: {
  ready: boolean
  onTakeView: () => void
  onPairParts: () => void
}) {
  const t = useT()
  const picture = useColorize((s) => s.projPicture)
  const pairs = useColorize((s) => s.projPairs)
  const step = useColorize((s) => s.projStep)
  const view = useColorize((s) => s.projView)
  const fromPairs = useColorize((s) => s.projViewFromPairs)
  const paint = useColorize((s) => s.paint)
  const worked = picture && fromPairs ? pairView({ picture, pairs }, paint) : null
  const colours = useColorize((s) => s.projColours)
  const usePalette = useColorize((s) => s.projUsePalette)
  const spotting = useColorize((s) => s.projSpotting)
  const active = useColorize((s) => s.active)
  const pairSpread = useColorize((s) => s.projPairSpread)
  const showPainter = useColorize((s) => s.projShowPainter)
  const showMarks = useColorize((s) => s.projShowMarks !== false)
  const pickingPicture = usePicturePicking()
  const [enlarged, setEnlarged] = useState(false)
  const pickingRegion = useColorize((s) => s.projPickRegion)
  const region = useColorize((s) => s.projRegion)
  const palette = useColorize((s) => s.palette)
  const setProjection = useColorize((s) => s.setProjection)
  const input = useRef<HTMLInputElement>(null)
  const open = () => input.current?.click()
  const sheets = useColorize((s) => s.projSheets)
  const sheet = useColorize((s) => s.projSheet)
  const done = completePairs(pairs).length
  // The pairs of every picture, for painting the parts at them all.
  const doneAll = done + sheets.reduce((n, sh, i) => (i === sheet ? n : n + completePairs(sh.pairs).length), 0)
  const spotCount = useColorize((s) => s.projSpots.length)
  const wallDrawing = useColorize((s) => s.projWallDrawing)
  // Each pair's colour as it will paint, read again as what it is read from
  // changes; and the pair whose colour is being chosen.
  useColorize((s) => s.projGroups)
  const [choosing, setChoosing] = useState<number | null>(null)
  useEffect(() => setChoosing(null), [sheet, picture])
  const readColours = picture ? pairColours() : []
  const keepShare = useColorize((s) => s.projKeepShare)
  const groupsNow = useColorize((s) => s.projGroups)
  // The palette too: a pair's colour, read in it, may change with it.
  useColorize((s) => s.palette)
  const keeps = picture ? pairs.map((p) => pairKeeps({ picture, groups: groupsNow, pairs }, p)) : []
  // To choose from: the picture's colours as listed, a group by its head,
  // those left out not; then the palette's not among them.
  const listed = picture ? colourGroups() : null
  const fromPicture = listed ? [...new Set(listed.of.filter((g) => g >= 0))].sort((a, b) => a - b).map((g) => listed.colours[g]) : []
  const seen = new Set(fromPicture.map((h) => h.toLowerCase()))
  const offered = { picture: fromPicture, palette: palette.filter((h) => !seen.has(h.toLowerCase())) }
  const offer = (hex: string) => (
    <button
      key={hex}
      className={'colorize-swatch' + (choosing !== null && readColours[choosing]?.chosen && readColours[choosing]?.colour === hex ? ' on' : '')}
      style={{ background: hex }}
      data-test={`colorize-pair-offer-${hex.slice(1)}`}
      title={t('colorize.pairColour.offer.title', { n: (choosing ?? 0) + 1, hex })}
      onClick={() => {
        if (choosing !== null) setPairColour(choosing, hex)
        setChoosing(null)
      }}
    />
  )

  return (
    <>
    <div className="group" data-test="colorize-projection">
      <div className="sec-head">
        {t('colorize.project.name')}
        <InfoDot title={t('colorize.project.name')}>
          <p>{t('colorize.project.info')}</p>
          <p>{t('colorize.project.info.pairs')}</p>
        </InfoDot>
      </div>

      {sheets.length > 1 && (
        <div className="colorize-sheets" role="tablist" aria-label={t('colorize.sheets.label')} data-test="colorize-sheets">
          {sheets.map((sh, i) => (
            <button
              key={sh.picture.url}
              role="tab"
              aria-selected={i === sheet}
              className={i === sheet ? 'on' : undefined}
              onClick={() => showSheet(i)}
              title={t('colorize.sheets.tab.title', { file: sh.picture.name, n: completePairs(i === sheet ? pairs : sh.pairs).length })}
            >
              <img src={sh.picture.url} alt="" draggable={false} />
              <span>{sh.picture.name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="toolrow">
        {picture ? (
          <button className="block" data-test="colorize-project-add" onClick={open} title={t('colorize.sheets.add.title')}>
            {t('colorize.sheets.add')}
          </button>
        ) : (
          <button className="block" data-test="colorize-project-open" onClick={open} title={t('colorize.project.open.title')}>
            {t('colorize.plate.open')}
          </button>
        )}
        {picture && (
          <button
            data-test="colorize-project-close"
            onClick={() => {
              // The pairs stay as spots, but no longer have the picture to
              // tell where their colours end.
              if (done === 0 || window.confirm(t('colorize.project.close.confirm', { n: done, file: picture.name }))) closeProjectionPicture()
            }}
            title={t('colorize.project.close.title')}>
            {t('colorize.project.close')}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
          hidden
          data-test="colorize-project-file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void openProjectionPicture(file)
          }}
        />
      </div>

      {picture && (
        <>
          <div
            className={'colorize-picture' + (pickingPicture ? ' picking' : '')}
            data-test="colorize-project-picture"
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              pickOnPicture((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height)
            }}
          >
            <PictureLayers picture={picture} />
          </div>
          <div className="toolrow">
            <button
              className={enlarged ? 'on' : undefined}
              aria-pressed={enlarged}
              data-test="colorize-zoom"
              onClick={() => setEnlarged(!enlarged)}
              title={t('colorize.zoom.open.title')}
            >
              {t(enlarged ? 'colorize.zoom.shut' : 'colorize.zoom.open')}
            </button>
          </div>
          {enlarged && <PictureWindow picture={picture} ready={ready} onClose={() => setEnlarged(false)} />}

          <div className="toolrow">
            <button
              className={pickingRegion ? 'on' : undefined}
              aria-pressed={pickingRegion}
              data-test="colorize-region-pick"
              disabled={!ready}
              onClick={() => setRegionPick(!pickingRegion)}
              title={t('colorize.region.pick.title')}
            >
              {t('colorize.region.pick')}
            </button>
            {pickingRegion && region && (
              <span className="colorize-pair-dot inline" style={{ background: palette[region.colour] }} title={t('colorize.region.colour.title')} />
            )}
          </div>
          {pickingRegion && <p className="hint">{t(region ? 'colorize.region.hint.model' : 'colorize.region.hint.picture')}</p>}

          {step !== null ? (
            <>
            <div className="toolrow">
              <p className="hint" data-test="colorize-project-step">
                {t(
                  step === 'either'
                    ? 'colorize.project.pick.either'
                    : step === 'picture'
                      ? 'colorize.project.pick.picture'
                      : 'colorize.project.pick.model',
                  { n: pairs.length },
                )}
              </p>
              <button className="primary" data-test="colorize-project-cancel" onClick={cancelPair} title={t('colorize.project.stop.title')}>
                {t('colorize.project.stop')}
              </button>
            </div>
            <p className="hint">{t('colorize.spots.hint.add')}</p>
            </>
          ) : (
            <div className="toolrow">
              <button data-test="colorize-project-pair" disabled={!ready} onClick={startPair} title={t('colorize.project.pair.title')}>
                {t('colorize.project.pair')}
              </button>
              {done > 0 && (
                <button data-test="colorize-project-pairs-clear" onClick={clearPairs}>
                  {t('colorize.project.pairs.clear')}
                </button>
              )}
            </div>
          )}

          {done > 0 && (
            <ul className="colorize-pairs" data-test="colorize-project-pairs">
              {pairs.map((p, i) =>
                p.picture && p.model ? (
                  <Fragment key={i}>
                    <li {...reachOf('pair', i)}>
                      <span className="colorize-pair-dot inline" style={{ background: PAIR_COLOURS[i % PAIR_COLOURS.length] }}>
                        {i + 1}
                      </span>
                      <button
                        className={
                          'colorize-swatch colorize-pair-colour' +
                          (readColours[i]?.chosen ? ' chosen' : '') +
                          (readColours[i]?.colour ? '' : ' out') +
                          (keeps[i]?.keep ? ' kept' : '') +
                          (choosing === i ? ' on' : '')
                        }
                        style={{ background: readColours[i]?.colour ?? 'transparent' }}
                        data-test={`colorize-pair-colour-${i}`}
                        aria-expanded={choosing === i}
                        onClick={() => setChoosing(choosing === i ? null : i)}
                        title={
                          t(
                            readColours[i]?.chosen ? 'colorize.pairColour.chosen.title' : readColours[i]?.colour ? 'colorize.pairColour.read.title' : 'colorize.pairColour.none.title',
                            { n: i + 1 },
                          ) + (keeps[i]?.keep ? '\n' + t('colorize.keep.on.title') : '')
                        }
                      />
                      <button
                        onClick={() => {
                          setChoosing(null)
                          removePair(i)
                        }}
                        title={t('colorize.project.pair.remove.title', { n: i + 1 })}
                      >
                        {t('colorize.project.pair.remove')}
                      </button>
                    </li>
                    {/* The colours to choose from, right under the pair. */}
                    {choosing === i && (
                      <li className="colorize-choice colorize-pair-chooser" data-test="colorize-pair-chooser" {...reachOf('pair', i)}>
                        <div className="hint">{t('colorize.pairColour.name', { n: i + 1 })}</div>
                        <label className="checkrow" title={t('colorize.keep.title')}>
                          <input type="checkbox" data-test="colorize-pair-keep" checked={keeps[i]?.keep === true} onChange={(e) => setPairKeep(i, e.target.checked)} />
                          <span>{t('colorize.keep')}</span>
                        </label>
                        {keeps[i]?.auto ? (
                          <p className="hint" data-test="colorize-pair-keep-auto">
                            {t(keeps[i].keep ? 'colorize.keep.auto.on' : 'colorize.keep.auto.off')}
                          </p>
                        ) : (
                          <div className="toolrow">
                            <button data-test="colorize-pair-keep-auto" onClick={() => setPairKeep(i, null)} title={t('colorize.keep.auto.title')}>
                              {t('colorize.keep.auto')}
                            </button>
                          </div>
                        )}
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
                          <button
                            data-test="colorize-pair-colour-reset"
                            disabled={!readColours[i]?.chosen}
                            onClick={() => setPairColour(i, null)}
                            title={t('colorize.pairColour.reset.title')}
                          >
                            {t('colorize.pairColour.reset')}
                          </button>
                          <button data-test="colorize-pair-colour-close" onClick={() => setChoosing(null)}>
                            {t('colorize.pairColour.close')}
                          </button>
                        </div>
                      </li>
                    )}
                  </Fragment>
                ) : null,
              )}
            </ul>
          )}
          <p className="hint">
            {done === 0
              ? t('colorize.project.fit.none')
              : done === 1
                ? t('colorize.project.fit.move')
                : done === 2
                  ? t('colorize.project.fit.turn')
                  : done === 3
                    ? t('colorize.project.fit.skew')
                    : t('colorize.project.fit.bend', { n: done })}
          </p>

          <label className="field" title={t('colorize.keep.share.title')}>
            <span>{t('colorize.keep.share')}</span>
            <input
              type="number" lang="en"
              min={Math.round(PROJECTION_RANGE.keepShare.min * 100)}
              max={Math.round(PROJECTION_RANGE.keepShare.max * 100)}
              step={1}
              data-test="colorize-keep-share"
              value={Math.round(keepShare * 100)}
              onChange={(e) => e.target.value !== '' && setProjection({ projKeepShare: Number(e.target.value) / 100 })}
            />
          </label>

          <label className="checkrow" title={t('colorize.view.fromPairs.title', { n: VIEW_PAIRS_MIN })}>
            <input
              type="checkbox"
              data-test="colorize-view-from-pairs"
              checked={fromPairs}
              onChange={(e) => setProjection({ projViewFromPairs: e.target.checked })}
            />
            <span>{t('colorize.view.fromPairs')}</span>
          </label>
          <div className="toolrow">
            <button data-test="colorize-project-view" disabled={!ready} onClick={onTakeView} title={t('colorize.project.view.title')}>
              {view || worked ? t('colorize.project.view.again') : t('colorize.project.view')}
            </button>
          </div>
          <div data-test="colorize-view-source">
            {worked ? (
              <>
                <p className="hint">{t('colorize.view.fromPairs.done', { n: worked.used.length })}</p>
                {worked.left.length > 0 && (
                  <p className="hint">{t('colorize.view.fromPairs.left', { n: worked.left.length, pairs: worked.left.map((i) => i + 1).join(', ') })}</p>
                )}
                {worked.miss > ROUGH_FIT && <p className="hint">{t('colorize.view.fromPairs.rough')}</p>}
              </>
            ) : (
              <>
                {fromPairs && (
                  <p className="hint">{done < VIEW_PAIRS_MIN ? t('colorize.view.fromPairs.few', { n: VIEW_PAIRS_MIN }) : t('colorize.view.fromPairs.flat')}</p>
                )}
                <p className="hint">{t(view ? 'colorize.project.view.taken' : 'colorize.project.view.none')}</p>
              </>
            )}
          </div>

          <label className="checkrow">
            <input type="checkbox" data-test="colorize-project-palette" checked={usePalette} onChange={(e) => setProjection({ projUsePalette: e.target.checked })} />
            <span>{t('colorize.project.usePalette')}</span>
          </label>
          {!usePalette && (
            <label className="field">
              <span>{t('colorize.plate.colours')}</span>
              <input
                type="number" lang="en"
                min={PROJECTION_RANGE.colours.min}
                max={PROJECTION_RANGE.colours.max}
                step={1}
                data-test="colorize-project-colours"
                value={colours}
                onChange={(e) => e.target.value !== '' && setProjection({ projColours: Number(e.target.value) })}
              />
            </label>
          )}
          <PictureColours />
        </>
      )}
    </div>

    {/* Spots, walls and painting the parts at them: on the model alone, so
        a model is coloured this way with no picture at all; a picture's
        pairs, when there are any, paint with them. */}
    <div className="group" data-test="colorize-marks">
      <div className="sec-head">
        {t('colorize.marks.name')}
        <InfoDot title={t('colorize.marks.name')}>
          <p>{t('colorize.marks.info')}</p>
          <p>{t('colorize.marks.info.walls')}</p>
        </InfoDot>
      </div>
      {spotting ? (
        <>
          <p className="hint" data-test="colorize-spots-step">
            {t('colorize.spots.place.hint')}
          </p>
          <div className="toolrow">
            <span className="colorize-pair-dot inline" style={{ background: palette[active] }} title={t('colorize.spots.place.colour')} />
            <button className="primary" data-test="colorize-spots-stop" onClick={stopSpots}>
              {t('colorize.spots.place.stop')}
            </button>
          </div>
        </>
      ) : (
        <div className="toolrow">
          <button data-test="colorize-spots-place" disabled={!ready} onClick={startSpots} title={t('colorize.spots.place.title')}>
            {t('colorize.spots.place')}
          </button>
        </div>
      )}
      <ModelMarks ready={ready} offered={offered} />

      <div className="colorize-pairparts">
        <button
          className="block"
          data-test="colorize-pair-parts"
          disabled={!ready || step !== null || wallDrawing || spotting || doneAll + spotCount === 0}
          onClick={onPairParts}
          title={t('colorize.pairParts.title')}
        >
          {t('colorize.pairParts')}
        </button>
        <InfoDot title={t('colorize.pairParts')}>
          <p>{t('colorize.pairParts.info')}</p>
          <p>{t('colorize.pairParts.info.colours')}</p>
        </InfoDot>
      </div>
      <label className="checkrow" title={t('colorize.pairParts.spread.title')}>
        <input type="checkbox" data-test="colorize-pair-spread" checked={pairSpread} onChange={(e) => setProjection({ projPairSpread: e.target.checked })} />
        <span>{t('colorize.pairParts.spread')}</span>
      </label>
      <label className="checkrow" title={t('colorize.painter.show.title')}>
        <input type="checkbox" data-test="colorize-show-painter" checked={showPainter} onChange={(e) => setProjection({ projShowPainter: e.target.checked })} />
        <span>{t('colorize.painter.show')}</span>
      </label>
      <label className="checkrow" title={t('colorize.marks.show.title')}>
        <input type="checkbox" data-test="colorize-show-marks" checked={showMarks} onChange={(e) => setProjection({ projShowMarks: e.target.checked })} />
        <span>{t('colorize.marks.show')}</span>
      </label>
    </div>
    </>
  )
}
