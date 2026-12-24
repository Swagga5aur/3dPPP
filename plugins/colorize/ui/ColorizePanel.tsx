// SPDX-License-Identifier: AGPL-3.0-only
// The Colourise faceplate: the scan, the palette, and the four ways of
// painting — the fine brush, which paints a round dab with a clean edge
// however large the scan's triangles; the fill, which recolours the stretch
// of one colour clicked, up to other colours and, if asked, sharp edges; the
// part, up to the grooves and creases around it; and the app's marking
// tools, which paint whole triangles.

import { useMark, brushRange } from '../../../src/state/markStore'
import { useStore } from '../../../src/state/store'
import { useLength } from '../../../src/app/useUnits'
import { Icon } from '../../../src/ui/icons'
import { InfoDot } from '../../../src/ui/InfoDot'
import { BrushNumber, BrushSlider, FaceAngleNumber, FaceAngleSlider, MarkTools } from '../../../src/ui/MarkTools'
import { ModelSlot } from '../../../src/ui/ModelSlot'
import { SCAN_ACCEPT } from '../../../src/core/formats'
import { keepFileColours, leaveFileColours, PICTURE_ACCEPT } from '../app/openColoured'
import { ALIKE_SHARE_RANGE, PART_RADIUS_RANGE, PLATE_RANGE, POCKET_SHARE_RANGE, partRadiusOf, useColorize, type ColorizeTool, type ColourFormat } from '../state/colorizeStore'
import { useT } from '../useT'
import { PaletteRow } from './PaletteRow'
import { ProjectionGroup } from './ProjectionGroup'
import { msg } from '../words'

const TOOLS: { id: ColorizeTool; icon: 'markBrush' | 'fillHoles' | 'islands' | 'markWindow' }[] = [
  { id: 'brush', icon: 'markBrush' },
  { id: 'fill', icon: 'fillHoles' },
  { id: 'part', icon: 'islands' },
  { id: 'mark', icon: 'markWindow' },
]

/** The groove radius to drag, on a log scale: a hundredth of the part's
 *  size matters as much as a tenth does. */
function PartRadiusSlider({ radius, modelSize, setRadius }: { radius: number; modelSize: number; setRadius: (r: number) => void }) {
  const t = useT()
  const lo = Math.log(Math.max(modelSize, 1e-6) * PART_RADIUS_RANGE.min)
  const hi = Math.log(Math.max(modelSize, 1e-6) * PART_RADIUS_RANGE.max)
  return (
    <input
      className="slider"
      type="range"
      min={0}
      max={1000}
      step={1}
      value={Math.round(((Math.min(Math.max(Math.log(radius), lo), hi) - lo) / (hi - lo)) * 1000)}
      aria-label={t('colorize.part.radius.aria')}
      data-test="colorize-part-radius-slider"
      onChange={(e) => setRadius(Math.exp(lo + (Number(e.target.value) / 1000) * (hi - lo)))}
    />
  )
}

/** A flat part made from a picture opened in the model slot: its size and
 *  its detail, to make it again at. Its colours are the palette's. */
function PictureGroup({ busy, onAgain }: { busy: boolean; onAgain: () => void }) {
  const t = useT()
  const len = useLength()
  const width = useColorize((s) => s.plateWidth)
  const depth = useColorize((s) => s.plateDepth)
  const keepShape = useColorize((s) => s.plateKeepShape)
  const from = useColorize((s) => s.plateFrom)
  const thickness = useColorize((s) => s.plateThickness)
  const detail = useColorize((s) => s.plateDetail)
  const setPlate = useColorize((s) => s.setPlate)
  return (
    <div className="group" data-test="colorize-picture">
      <div className="sec-head">
        {t('colorize.plate.name')}
        <InfoDot title={t('colorize.plate.name')}>
          <p>{t('colorize.plate.info')}</p>
        </InfoDot>
      </div>
      <label className="field">
        <span>{t('colorize.plate.width', { unit: len.word() })}</span>
        <BrushNumber diameter={width} setDiameter={(v) => setPlate({ plateWidth: v })} testId="colorize-plate-width" />
      </label>
      <label className="checkrow">
        <input type="checkbox" data-test="colorize-plate-keep-shape" checked={keepShape} onChange={(e) => setPlate({ plateKeepShape: e.target.checked })} />
        <span>{t('colorize.plate.keepShape')}</span>
      </label>
      {!keepShape && (
        <label className="field">
          <span>{t('colorize.plate.depth', { unit: len.word() })}</span>
          <BrushNumber diameter={depth} setDiameter={(v) => setPlate({ plateDepth: v })} testId="colorize-plate-depth" />
        </label>
      )}
      <label className="field">
        <span>{t('colorize.plate.thickness', { unit: len.word() })}</span>
        <BrushNumber diameter={thickness} setDiameter={(v) => setPlate({ plateThickness: v })} testId="colorize-plate-thickness" />
      </label>
      <label className="field">
        <span>{t('colorize.plate.detail')}</span>
        <input
          type="number" lang="en"
          min={PLATE_RANGE.detail.min}
          max={PLATE_RANGE.detail.max}
          step={10}
          data-test="colorize-plate-detail"
          value={detail}
          onChange={(e) => e.target.value !== '' && setPlate({ plateDetail: Number(e.target.value) })}
        />
      </label>
      {from && (
        <div className="toolrow">
          <button className="block" data-test="colorize-plate-again" disabled={busy} onClick={onAgain} title={t('colorize.plate.again.title', { file: from })}>
            {t('colorize.plate.again')}
          </button>
        </div>
      )}
    </div>
  )
}

/** The most of a file's colours shown before it is asked about. */
const CHIPS = 24

/** The scan came as a coloured 3MF: whether to keep its colours, asked as it
 *  is opened, and a way to take them later. */
function FileColoursAsk({ ready }: { ready: boolean }) {
  const t = useT()
  const file = useColorize((s) => s.fileColours)
  const ask = useColorize((s) => s.fileAsk)
  const taken = useColorize((s) => s.fileColours !== null && s.plate?.picture === s.fileColours.key)
  if (!file || taken) return null
  if (!ask) {
    return (
      <div className="toolrow">
        <button data-test="colorize-file-take" disabled={!ready} onClick={keepFileColours} title={t('colorize.file.take.title')}>
          {t('colorize.file.take')}
        </button>
      </div>
    )
  }
  return (
    <div className="colorize-choice" data-test="colorize-file-ask" role="group" aria-label={t('colorize.file.ask.aria')}>
      <p>{t('colorize.file.ask', { n: file.colours.length })}</p>
      <div className="colorize-file-chips" aria-hidden="true">
        {file.colours.slice(0, CHIPS).map((h) => (
          <span key={h} style={{ background: h }} />
        ))}
      </div>
      <p className="hint">{t('colorize.file.ask.hint')}</p>
      <div className="toolrow">
        <button className="primary" data-test="colorize-file-keep" disabled={!ready} onClick={keepFileColours}>
          {t('colorize.file.keep')}
        </button>
        <button data-test="colorize-file-fresh" onClick={leaveFileColours}>
          {t('colorize.file.fresh')}
        </button>
      </div>
    </div>
  )
}

export function ColorizePanel({
  onOpenScan,
  onPaint,
  onUnpaint,
  onClearMarking,
  onClearAll,
  onExport,
  onPictureAgain,
  onTakeView,
  onPairParts,
  onSpread,
  onPockets,
  onAlike,
}: {
  onOpenScan: (file: File) => void
  /** Paint the whole triangles marked with the colour in hand. */
  onPaint: () => void
  /** Take the colour off the whole triangles marked. */
  onUnpaint: () => void
  onClearMarking: () => void
  onClearAll: () => void
  /** Save the painted scan as a 3MF in its colours. */
  onExport: () => void
  /** Make the last picture's plate again at the sizes set now. */
  onPictureAgain: () => void
  /** Take the direction to lay a picture along from the view. */
  onTakeView: () => void
  /** Paint the part under each pair in the palette's colour nearest the
   *  picture's there. */
  onPairParts: () => void
  /** Give the bare surface the colour of the nearest painted surface. */
  onSpread: () => void
  /** What becomes of the pockets of the part waiting to be painted. */
  onPockets: (how: 'all' | 'none' | 'chosen' | 'cancel') => void
  /** The part waiting painted with the parts chosen shaped like it, or not. */
  onAlike: (how: 'paint' | 'cancel') => void
}) {
  const scanName = useStore((s) => s.fileName)
  const isPlate = useColorize((s) => s.plateScan === scanName) && scanName !== null
  const fromFile = useColorize((s) => s.fileColours !== null && s.plate?.picture === s.fileColours.key)
  const exportFormat = useColorize((s) => s.exportFormat)
  const scanTriangles = useStore((s) => s.triangleCount)
  const busy = useStore((s) => s.busy)
  const modelSize = useStore((s) => s.modelSize)
  const marked = useMark((s) => s.count)
  const diameter = useMark((s) => s.diameter)
  const setDiameter = useMark((s) => s.setDiameter)
  const palette = useColorize((s) => s.palette)
  const active = useColorize((s) => s.active)
  const tool = useColorize((s) => s.tool)
  const erase = useColorize((s) => s.erase)
  const paint = useColorize((s) => s.paint)
  // The paint changes in place; its version says when to read it again.
  useColorize((s) => s.version)
  const setColour = useColorize((s) => s.setColour)
  const setTool = useColorize((s) => s.setTool)
  const setErase = useColorize((s) => s.setErase)
  const fillByAngle = useColorize((s) => s.fillByAngle)
  const fillAngle = useColorize((s) => s.fillAngle)
  const setFillByAngle = useColorize((s) => s.setFillByAngle)
  const setFillAngle = useColorize((s) => s.setFillAngle)
  const partRadius = useColorize((s) => partRadiusOf(s, modelSize))
  const partAuto = useColorize((s) => s.partRadius === null)
  const setPartRadius = useColorize((s) => s.setPartRadius)
  const pockets = useColorize((s) => s.partPockets)
  const pocketShare = useColorize((s) => s.partPocketShare)
  const setPartPockets = useColorize((s) => s.setPartPockets)
  const pocketChoice = useColorize((s) => s.pocketChoice)
  const alike = useColorize((s) => s.partAlike)
  const alikeShare = useColorize((s) => s.partAlikeShare)
  const setPartAlike = useColorize((s) => s.setPartAlike)
  const alikeChoice = useColorize((s) => s.alikeChoice)
  const len = useLength()
  const t = useT()

  const ready = scanName !== null && paint !== null && !busy
  const painted = paint?.painted ?? false

  return (
    <aside className="panel">
      <div className="group">
        <div className="sec-head">{t('panel.model')}</div>
        <ModelSlot
          role="Scan"
          name={scanName}
          detail={t('colorize.panel.model.triangles', { n: scanTriangles })}
          dotColor="#8b9099"
          busy={busy}
          emptyLabel={t('colorize.panel.model.none')}
          accept={`${SCAN_ACCEPT},${PICTURE_ACCEPT}`}
          multiple
          formats={t('colorize.panel.model.formats')}
          onOpen={onOpenScan}
        />
      </div>

      {/* Only while the scan is the plate a picture made. */}
      {isPlate && <PictureGroup busy={busy} onAgain={onPictureAgain} />}

      {scanName && (
        <div className="group" data-test="colorize-paint">
          <div className="sec-head">
            {t('colorize.paint.name')}
            <InfoDot title={t('colorize.paint.info.title')}>
              <p>{t.rich('colorize.paint.info.brush')}</p>
              <p>{t.rich('colorize.paint.info.fill')}</p>
              <p>{t.rich('colorize.paint.info.part')}</p>
              <p>{t.rich('colorize.paint.info.mark')}</p>
              <p>{t.rich('colorize.paint.info.shown')}</p>
              {isPlate && <p>{t.rich('colorize.plate.palette.info')}</p>}
              {fromFile && <p>{t.rich('colorize.file.palette.info')}</p>}
            </InfoDot>
          </div>

          <FileColoursAsk ready={ready} />
          <PaletteRow isPlate={isPlate} ready={ready} />
          {/* The browser's colour picker, behind a button that says what it
              does: the input itself is hidden under it, so a click on any
              part of the button opens it. */}
          <label className="colorize-edit withicon" title={t('colorize.palette.edit.title')}>
            <Icon name="scanColours" size={16} />
            <span>{t('colorize.palette.edit')}</span>
            <span className="colorize-edit-dot" style={{ background: palette[active] }} />
            <input
              type="color"
              data-test="colorize-colour"
              aria-label={t('colorize.palette.edit.title')}
              value={palette[active]}
              onChange={(e) => setColour(active, e.target.value)}
            />
          </label>

          <div className="moderow" role="radiogroup" aria-label={t('colorize.tool.aria')}>
            {TOOLS.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={tool === m.id}
                className={tool === m.id ? 'withicon on' : 'withicon'}
                data-test={`colorize-tool-${m.id}`}
                title={t(`colorize.tool.${m.id}.title`)}
                onClick={() => setTool(m.id)}
              >
                <Icon name={m.icon} size={16} />
                {t(`colorize.tool.${m.id}`)}
              </button>
            ))}
          </div>

          {tool === 'brush' ? (
            <>
              <label className="field">
                <span>{t('mark.brush.size', { unit: len.word() })}</span>
                <BrushNumber diameter={diameter} setDiameter={setDiameter} testId="colorize-brush-diameter" />
              </label>
              <BrushSlider diameter={diameter} setDiameter={setDiameter} brush={brushRange(modelSize)} />
              <label className="checkrow">
                <input type="checkbox" data-test="colorize-erase" checked={erase} onChange={(e) => setErase(e.target.checked)} />
                <span>{t('colorize.brush.erase')}</span>
              </label>
              <p className="hint">{t('colorize.brush.hint')}</p>
            </>
          ) : tool === 'fill' ? (
            <>
              <label className="checkrow">
                <input type="checkbox" data-test="colorize-fill-by-angle" checked={fillByAngle} onChange={(e) => setFillByAngle(e.target.checked)} />
                <span>{t('colorize.fill.byAngle')}</span>
                <InfoDot title={t('colorize.fill.byAngle')}>
                  <p>{t('colorize.fill.byAngle.info')}</p>
                </InfoDot>
              </label>
              {fillByAngle && (
                <>
                  <label className="field">
                    <span>{t('colorize.fill.angle')}</span>
                    <FaceAngleNumber angle={fillAngle} setAngle={setFillAngle} testId="colorize-fill-angle" />
                  </label>
                  <FaceAngleSlider angle={fillAngle} setAngle={setFillAngle} />
                </>
              )}
              <label className="checkrow">
                <input type="checkbox" data-test="colorize-erase" checked={erase} onChange={(e) => setErase(e.target.checked)} />
                <span>{t('colorize.brush.erase')}</span>
              </label>
              <p className="hint">{t('colorize.fill.hint')}</p>
            </>
          ) : tool === 'part' ? (
            <>
              <label className="field">
                <span>
                  {t('colorize.part.radius', { unit: len.word() })}
                  <InfoDot title={t('colorize.part.radius.aria')}>
                    <p>{t('colorize.part.radius.info')}</p>
                  </InfoDot>
                </span>
                <BrushNumber diameter={partRadius} setDiameter={setPartRadius} testId="colorize-part-radius" />
              </label>
              <PartRadiusSlider radius={partRadius} modelSize={modelSize} setRadius={setPartRadius} />
              {!partAuto && (
                <div className="toolrow">
                  <button data-test="colorize-part-radius-auto" onClick={() => setPartRadius(null)} title={t('colorize.part.radius.auto.title')}>
                    {t('colorize.part.radius.auto')}
                  </button>
                </div>
              )}
              <label className="checkrow">
                <input type="checkbox" data-test="colorize-part-pockets" checked={pockets} onChange={(e) => setPartPockets({ on: e.target.checked })} />
                <span>{t('colorize.part.pockets')}</span>
                <InfoDot title={t('colorize.part.pockets')}>
                  <p>{t('colorize.part.pockets.info')}</p>
                </InfoDot>
              </label>
              {pockets && (
                <label className="field">
                  <span>{t('colorize.part.pockets.share')}</span>
                  <input
                    type="number" lang="en"
                    min={Math.round(POCKET_SHARE_RANGE.min * 100)}
                    max={Math.round(POCKET_SHARE_RANGE.max * 100)}
                    step={1}
                    data-test="colorize-part-pockets-share"
                    value={Math.round(pocketShare * 100)}
                    onChange={(e) => e.target.value !== '' && setPartPockets({ share: Number(e.target.value) / 100 })}
                  />
                </label>
              )}
              <label className="checkrow">
                <input type="checkbox" data-test="colorize-part-alike" checked={alike} onChange={(e) => setPartAlike({ on: e.target.checked })} />
                <span>{t('colorize.part.alike')}</span>
                <InfoDot title={t('colorize.part.alike')}>
                  <p>{t('colorize.part.alike.info')}</p>
                </InfoDot>
              </label>
              {alike && (
                <label className="field" title={t('colorize.part.alike.share.title')}>
                  <span>{t('colorize.part.alike.share')}</span>
                  <input
                    type="number" lang="en"
                    min={Math.round(ALIKE_SHARE_RANGE.min * 100)}
                    max={Math.round(ALIKE_SHARE_RANGE.max * 100)}
                    step={5}
                    data-test="colorize-part-alike-share"
                    value={Math.round(alikeShare * 100)}
                    onChange={(e) => e.target.value !== '' && setPartAlike({ share: Number(e.target.value) / 100 })}
                  />
                </label>
              )}
              <label className="checkrow">
                <input type="checkbox" data-test="colorize-erase" checked={erase} onChange={(e) => setErase(e.target.checked)} />
                <span>{t('colorize.brush.erase')}</span>
              </label>
              {alikeChoice ? (
                <div className="colorize-choice" data-test="colorize-alike-choice" role="dialog" aria-label={t('colorize.alike.title')}>
                  <p>{alikeChoice.count === 0 ? t('colorize.alike.none') : t('colorize.alike.found', { n: alikeChoice.count, chosen: alikeChoice.chosen })}</p>
                  <p className="hint">{t('colorize.alike.hint')}</p>
                  <div className="toolrow">
                    <button className="primary" data-test="colorize-alike-paint" onClick={() => onAlike('paint')}>
                      {t('colorize.alike.paint', { n: alikeChoice.chosen + 1 })}
                    </button>
                    <button data-test="colorize-alike-cancel" onClick={() => onAlike('cancel')}>
                      {t('colorize.project.cancel')}
                    </button>
                  </div>
                </div>
              ) : pocketChoice ? (
                <div className="colorize-choice" data-test="colorize-pocket-choice" role="dialog" aria-label={t('colorize.pockets.title')}>
                  <p>{t('colorize.pockets.found', { n: pocketChoice.count, collapsed: pocketChoice.collapsed })}</p>
                  <p className="hint">{t('colorize.pockets.hint')}</p>
                  <div className="toolrow">
                    <button className="primary" data-test="colorize-pockets-all" onClick={() => onPockets('all')}>
                      {t('colorize.pockets.all')}
                    </button>
                    <button data-test="colorize-pockets-none" onClick={() => onPockets('none')}>
                      {t('colorize.pockets.none')}
                    </button>
                  </div>
                  <div className="toolrow">
                    <button data-test="colorize-pockets-chosen" onClick={() => onPockets('chosen')}>
                      {t('colorize.pockets.chosen')}
                    </button>
                    <button data-test="colorize-pockets-cancel" onClick={() => onPockets('cancel')}>
                      {t('colorize.project.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="hint">{t('colorize.part.hint')}</p>
              )}
            </>
          ) : (
            <>
              <MarkTools escapeNote={msg('colorize.mark.escape')} onClear={onClearMarking} />
              <div className="toolrow">
                <button className="primary" data-test="colorize-paint-marked" data-confirm={1} disabled={!ready || marked === 0} onClick={onPaint} title={t('colorize.paint.run.title')}>
                  {t('colorize.paint.run')}
                </button>
                <button data-test="colorize-unpaint-marked" disabled={!ready || marked === 0} onClick={onUnpaint} title={t('colorize.unpaint.title')}>
                  {t('colorize.unpaint')}
                </button>
              </div>
              {ready && marked === 0 && <p className="hint">{t('colorize.paint.hint')}</p>}
            </>
          )}

          <div className="toolrow">
            <button data-test="colorize-spread" disabled={!ready || !painted} onClick={onSpread} title={t(marked > 0 ? 'colorize.spread.title.marked' : 'colorize.spread.title')}>
              {t('colorize.spread')}
            </button>
            <button data-test="colorize-clear-all" disabled={!ready || !painted} onClick={onClearAll} title={t('colorize.clear.title')}>
              {t('colorize.clear')}
            </button>
          </div>
          <div className="toolrow">
            <select
              data-test="colorize-export-format"
              aria-label={t('colorize.export.format')}
              value={exportFormat}
              onChange={(e) => useColorize.setState({ exportFormat: e.target.value as ColourFormat })}
            >
              <option value="3mf" title={t('colorize.export.3mf.title')}>
                {t('colorize.export.3mf')}
              </option>
              <option value="obj" title={t('colorize.export.obj.title')}>
                {t('colorize.export.obj')}
              </option>
            </select>
            <button className="primary" data-test="colorize-export" disabled={!ready || !painted} onClick={onExport} title={t(`colorize.export.${exportFormat}.title`)}>
              {t('colorize.export')}
            </button>
          </div>
        </div>
      )}

      {/* Not for a plate: it has its picture's colours, and no parts to tell
          apart by their grooves. */}
      {scanName && !isPlate && <ProjectionGroup ready={ready} onTakeView={onTakeView} onPairParts={onPairParts} />}
    </aside>
  )
}
