// SPDX-License-Identifier: AGPL-3.0-only
// The Assemble faceplate: the model and the pieces it is cut into; the cut in
// hand — flat across the selected piece like a slicer's, or along a ring
// drawn round it on its surface — and the connectors that will hold the two
// pieces together; and the pieces out as one 3MF.

import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { ModelSlot } from '../../../src/ui/ModelSlot'
import { NumberField } from '../../../src/ui/NumberField'
import { SCAN_ACCEPT } from '../../../src/core/formats'
import { offeredPaint, useSurfacePaint } from '../../../src/app/surfacePaint'
import { useLength } from '../../../src/app/useUnits'
import { percentOf, scaleTo } from '../app/assembleActions'
import { insideFace } from '../core/cutFace'
import { FLEX_SIZE, type FlexSpan, type FlexStyle, type JointRoom } from '../core/flexJoint'
import { SCALE_RANGE } from '../core/scalePieces'
import { boxOfAll, faceInHand, flexGapInHand, flexInHand, flexRoomInHand, flexSizeShown, flexSpanInHand, reachAlong, selectedPiece } from '../app/cutInHand'
import { CONNECTOR_RANGE, DOWEL_TINT, FLEX_RANGE, PIECE_TINTS, planeNormal, TILT_RANGE, useAssemble, type PlaneAxis } from '../state/assembleStore'
import { useT } from '../useT'

const AXES: PlaneAxis[] = ['x', 'y', 'z']
const STYLES: FlexStyle[] = ['rings', 'cone', 'pin']
const SPANS: FlexSpan[] = ['start', 'middle', 'end']

export function AssemblePanel({
  onOpenScan,
  onCut,
  onEachArea,
  onExportAll,
  onExportPiece,
  onStartAgain,
}: {
  onOpenScan: (f: File) => void
  onCut: () => void
  onEachArea: () => void
  onExportAll: () => void
  onExportPiece: (id: number) => void
  onStartAgain: () => void
}) {
  const t = useT()
  const scanName = useStore((s) => s.fileName)
  const scanTriangles = useStore((s) => s.triangleCount)
  const scanBusy = useStore((s) => s.busy)
  const s = useAssemble()
  // Asked of on every render: whether Colourise's paint has moved on.
  const offer = useSurfacePaint((p) => offeredPaint(p.bySource))
  const paintNewer = s.pieces.length > 0 && offer !== null && offer.version !== s.paintVersion
  const piece = selectedPiece()
  const face = faceInHand()
  const busy = s.busy || scanBusy
  const onFace = face ? s.connectors.filter((c) => insideFace(face, c.x, c.y)).length : 0
  const offFace = s.connectors.length - onFace
  const flexible = s.connKind === 'flex'
  const hinge = s.flexStyle !== 'rings'
  const span = flexSpanInHand()
  const flexFits = flexible && flexInHand().length > 0
  const room = flexible ? flexRoomInHand() : null

  return (
    <aside className="panel assemble-panel">
      <div className="group">
        <div className="sec-head">{t('panel.model')}</div>
        <ModelSlot
          role="Scan"
          name={scanName}
          detail={t('assemble.model.triangles', { n: scanTriangles })}
          dotColor="#8b9099"
          busy={busy}
          accept={SCAN_ACCEPT}
          onOpen={onOpenScan}
        />
      </div>

      {s.pieces.length > 0 && (
        <div className="group" data-test="assemble-pieces">
          <div className="sec-head">
            {t('assemble.pieces.name')}
            <InfoDot title={t('assemble.pieces.name')}>
              <p>{t('assemble.pieces.info')}</p>
              <p>{t('assemble.pieces.info.paint')}</p>
            </InfoDot>
          </div>
          <ul className="assemble-list">
            {s.pieces.map((p) => (
              <li key={p.id} className={p.id === s.selected ? 'on' : undefined} data-test={`assemble-piece-${p.id}`}>
                <button className="assemble-pick" disabled={busy} onClick={() => s.select(p.id === s.selected ? null : p.id)} title={t('assemble.pieces.select')}>
                  <span className="dot" style={{ background: p.dowel ? DOWEL_TINT : s.palette ? 'conic-gradient(#e0a458, #7aa6d8, #8cc084, #e0a458)' : PIECE_TINTS[p.tint % PIECE_TINTS.length] }} />
                  <span className="assemble-name">{p.name}</span>
                  <span className="assemble-count">{t('assemble.model.triangles', { n: p.mesh.indices.length / 3 })}</span>
                </button>
                <button className="ghost small" disabled={busy} title={t('assemble.pieces.stl.title')} onClick={() => onExportPiece(p.id)}>
                  {t('assemble.pieces.stl')}
                </button>
              </li>
            ))}
          </ul>
          <label className="field">
            <span>{t('assemble.explode')}</span>
            <input
              className="slider"
              type="range"
              min={0}
              max={100}
              value={Math.round(s.explode * 100)}
              aria-label={t('assemble.explode')}
              data-test="assemble-explode"
              onChange={(e) => s.setExplode(Number(e.target.value) / 100)}
            />
          </label>
          {paintNewer && (
            <p className="hint" data-test="assemble-paint-newer">
              {t('assemble.pieces.paintNewer')}
            </p>
          )}
          <div className="assemble-row">
            <button className="primary" data-test="assemble-export" disabled={busy} onClick={onExportAll} title={t('assemble.export.title')}>
              {t('assemble.export')}
            </button>
            <button className="ghost" data-test="assemble-again" disabled={busy} onClick={onStartAgain} title={t('assemble.again.title')}>
              {t('assemble.again')}
            </button>
          </div>
        </div>
      )}

      {s.pieces.length > 0 && <ScaleGroup busy={busy} />}

      {s.pieces.length > 0 && (
        <div className="group" data-test="assemble-cut">
          <div className="sec-head">
            {t('assemble.cut.name')}
            <InfoDot title={t('assemble.cut.name')}>
              <p>{t.rich('assemble.cut.info.plane')}</p>
              <p>{t.rich('assemble.cut.info.ring')}</p>
              <p>{t('assemble.cut.info.closed')}</p>
            </InfoDot>
          </div>
          {!piece ? (
            <p className="hint">{t('assemble.cut.choose')}</p>
          ) : (
            <>
              <div className="moderow" role="radiogroup" aria-label={t('assemble.cut.name')}>
                {(['plane', 'ring'] as const).map((k) => (
                  <button
                    key={k}
                    role="radio"
                    aria-checked={s.tool === k}
                    className={s.tool === k ? 'on' : undefined}
                    data-test={`assemble-tool-${k}`}
                    disabled={busy}
                    onClick={() => s.setTool(k)}
                  >
                    {t(k === 'plane' ? 'assemble.tool.plane' : 'assemble.tool.ring')}
                  </button>
                ))}
              </div>
              {s.tool === 'plane' && <PlaneFields busy={busy} />}
              {s.tool === 'ring' && <RingFields busy={busy} />}
            </>
          )}
        </div>
      )}

      {piece && s.tool && face && (
        <div className="group" data-test="assemble-connectors">
          <div className="sec-head">
            {t('assemble.connect.name')}
            <InfoDot title={t('assemble.connect.name')}>
              <p>{t.rich('assemble.connect.info.peg')}</p>
              <p>{t.rich('assemble.connect.info.dowel')}</p>
              <p>{t.rich('assemble.connect.info.flex')}</p>
              <p>{t('assemble.connect.info.sizes')}</p>
            </InfoDot>
          </div>
          <div className="moderow" role="radiogroup" aria-label={t('assemble.connect.kind')}>
            {(['peg', 'dowel', 'flex'] as const).map((k) => (
              <button key={k} role="radio" aria-checked={s.connKind === k} className={s.connKind === k ? 'on' : undefined} data-test={`assemble-kind-${k}`} disabled={busy} onClick={() => s.setConnector({ connKind: k })}>
                {t(k === 'peg' ? 'assemble.connect.peg' : k === 'dowel' ? 'assemble.connect.dowel' : 'assemble.connect.flex')}
              </button>
            ))}
          </div>
          {flexible ? (
            <>
              <div className="moderow" role="radiogroup" aria-label={t('assemble.flex.style')}>
                {STYLES.map((k) => (
                  <button key={k} role="radio" aria-checked={s.flexStyle === k} className={s.flexStyle === k ? 'on' : undefined} data-test={`assemble-flex-${k}`} disabled={busy} onClick={() => s.setConnector({ flexStyle: k })}>
                    {t(`assemble.flex.style.${k}`)}
                  </button>
                ))}
              </div>
              <p className="hint">{t(`assemble.flex.style.${s.flexStyle}.hint`)}</p>
              <div className="field">
                <span>{t('assemble.flex.span')}</span>
                <div className="moderow" role="radiogroup" aria-label={t('assemble.flex.span')}>
                  {SPANS.map((k) => (
                    <button key={k} role="radio" aria-checked={span === k} className={span === k ? 'on' : undefined} data-test={`assemble-flex-span-${k}`} disabled={busy} onClick={() => s.setConnector({ flexSpan: k })}>
                      {t(`assemble.flex.span.${k}`)}
                    </button>
                  ))}
                </div>
              </div>
              <p className="hint">{t(`assemble.flex.span.${span}.hint`)}</p>
              <NumberField label={t(hinge ? 'assemble.flex.size.hinge' : 'assemble.flex.size')} testId="assemble-flex-size" kind="length" value={flexSizeShown()} step={0.1} min={FLEX_SIZE.min} disabled={busy} hint={t(hinge ? 'assemble.flex.size.hinge.hint' : 'assemble.flex.size.hint')} onCommit={(v) => s.setConnector({ flexSize: clamp(v, FLEX_SIZE) })} />
              <ThinnestAdvised size={flexSizeShown()} hinge={hinge} />
              <NumberField label={t('assemble.flex.gap')} testId="assemble-flex-gap" kind="length" value={flexGapInHand()} step={0.05} min={FLEX_RANGE.gap.min} disabled={busy} hint={t('assemble.flex.gap.hint')} onCommit={(v) => s.setConnector({ flexGap: clamp(v, FLEX_RANGE.gap) })} />
              <NumberField label={t('assemble.flex.bend')} testId="assemble-flex-bend" unit="°" value={s.flexBend} step={5} min={FLEX_RANGE.bend.min} disabled={busy} hint={t('assemble.flex.bend.hint')} onCommit={(v) => s.setConnector({ flexBend: clamp(v, FLEX_RANGE.bend) })} />
              <NumberField label={t('assemble.flex.turn')} testId="assemble-flex-turn" unit="°" value={s.flexTurn} step={5} min={FLEX_RANGE.turn.min} disabled={busy} hint={t(hinge ? 'assemble.flex.turn.hinge.hint' : 'assemble.flex.turn.hint')} onCommit={(v) => s.setConnector({ flexTurn: clamp(v, FLEX_RANGE.turn) })} />
              <input
                className="slider"
                type="range"
                min={FLEX_RANGE.turn.min}
                max={FLEX_RANGE.turn.max}
                step={5}
                value={s.flexTurn}
                aria-label={t('assemble.flex.turn')}
                data-test="assemble-flex-turn-slider"
                disabled={busy}
                onChange={(e) => s.setConnector({ flexTurn: Number(e.target.value) })}
              />
              {room?.unfilled && (
                <p className="hint" data-test="assemble-flex-unfilled">
                  {t(hinge ? 'assemble.flex.turn.hinge.unfilled' : 'assemble.flex.turn.unfilled')}
                </p>
              )}
            </>
          ) : (
            <>
              <div className="moderow" role="radiogroup" aria-label={t('assemble.connect.shape')}>
                {(['round', 'square'] as const).map((k) => (
                  <button key={k} role="radio" aria-checked={s.connShape === k} className={s.connShape === k ? 'on' : undefined} data-test={`assemble-shape-${k}`} disabled={busy} onClick={() => s.setConnector({ connShape: k })}>
                    {t(k === 'round' ? 'assemble.connect.round' : 'assemble.connect.square')}
                  </button>
                ))}
              </div>
              <NumberField label={t('assemble.connect.size')} testId="assemble-size" kind="length" value={s.connSize} step={0.1} min={CONNECTOR_RANGE.size.min} disabled={busy} onCommit={(v) => s.setConnector({ connSize: clamp(v, CONNECTOR_RANGE.size) })} />
              <NumberField label={t('assemble.connect.depth')} testId="assemble-depth" kind="length" value={s.connDepth} step={0.5} min={CONNECTOR_RANGE.depth.min} disabled={busy} hint={t('assemble.connect.depth.hint')} onCommit={(v) => s.setConnector({ connDepth: clamp(v, CONNECTOR_RANGE.depth) })} />
              <NumberField label={t('assemble.connect.clearance')} testId="assemble-clearance" kind="length" value={s.connClearance} step={0.05} min={CONNECTOR_RANGE.clearance.min} disabled={busy} hint={t('assemble.connect.clearance.hint')} onCommit={(v) => s.setConnector({ connClearance: clamp(v, CONNECTOR_RANGE.clearance) })} />
            </>
          )}
          {s.connKind === 'peg' && (
            <div className="field">
              <span>{t('assemble.connect.pegOn')}</span>
              <div className="moderow" role="radiogroup" aria-label={t('assemble.connect.pegOn')}>
                {([true, false] as const).map((plus) => (
                  <button key={String(plus)} role="radio" aria-checked={s.pegOnPlus === plus} className={s.pegOnPlus === plus ? 'on' : undefined} data-test={`assemble-peg-${plus ? 'plus' : 'minus'}`} disabled={busy} onClick={() => s.setConnector({ pegOnPlus: plus })}>
                    {sideWords(t, plus, s.tool === 'plane' && s.planeTiltA === 0 && s.planeTiltB === 0 ? s.planeAxis : null)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {s.palette && (
            <label className="field">
              <span>{t('assemble.connect.capColour')}</span>
              <select
                data-test="assemble-cap-colour"
                disabled={busy}
                value={String(s.capColour)}
                onChange={(e) => s.setConnector({ capColour: e.target.value === 'around' ? 'around' : Number(e.target.value) })}
              >
                <option value="around">{t('assemble.connect.capColour.around')}</option>
                <option value="0">{t('assemble.connect.capColour.bare')}</option>
                {s.palette.map((hex, i) => (
                  <option key={i} value={String(i + 1)}>
                    {t('assemble.connect.capColour.n', { n: i + 1, hex })}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="assemble-row">
            <button className={s.placing ? 'on' : undefined} data-test="assemble-place" disabled={busy} onClick={() => s.setPlacing(!s.placing)} title={t('assemble.connect.place.title')}>
              {t(s.placing ? 'assemble.connect.placing' : flexible ? 'assemble.flex.place' : 'assemble.connect.place')}
            </button>
            {flexible ? (
              <button data-test="assemble-flex-fit" disabled={busy || (s.flexSize === null && s.connectors.length === 0)} onClick={() => useAssemble.setState({ connectors: [], flexSize: null, placing: false })} title={t('assemble.flex.fit.title')}>
                {t('assemble.flex.fit')}
              </button>
            ) : (
              <button data-test="assemble-each" disabled={busy} onClick={onEachArea} title={t('assemble.connect.each.title')}>
                {t('assemble.connect.each')}
              </button>
            )}
          </div>
          {flexible ? (
            <>
              {room && <RoomNeeded room={room} busy={busy} hinge={hinge} span={span} />}
              <p className={flexFits ? 'hint' : 'hint assemble-bad'} data-test="assemble-flex-state">
                {t(flexFits ? 'assemble.flex.ready' : room?.onFace ? 'assemble.flex.sticksOut' : 'assemble.flex.noRoom')}
              </p>
            </>
          ) : (
            <p className="hint" data-test="assemble-connector-count">
              {t('assemble.connect.count', { n: onFace })}
              {offFace > 0 && <> {t('assemble.connect.off', { n: offFace })}</>}
              {s.connectors.length > 0 && (
                <>
                  {' '}
                  <button className="linkish" disabled={busy} onClick={() => useAssemble.setState({ connectors: [] })}>
                    {t('assemble.connect.clear')}
                  </button>
                </>
              )}
            </p>
          )}
        </div>
      )}

      {piece && s.tool && (
        <div className="group">
          <button className="primary block" data-test="assemble-make-cut" data-confirm={1} disabled={busy || !face || (flexible && !flexFits)} onClick={onCut}>
            {s.busy ? (
              <>
                <span className="spinner" />
                {t('assemble.cut.cutting')}
              </>
            ) : (
              flexible ? t('assemble.cut.make.flex') : onFace === 0 ? t('assemble.cut.make.none') : t('assemble.cut.make', { n: onFace })
            )}
          </button>
          {!face && <p className="hint">{t(s.tool === 'plane' ? 'assemble.plane.misses' : 'assemble.ring.notClosed')}</p>}
        </div>
      )}

      {s.notice && (
        <p className={s.notice.bad ? 'hint assemble-bad' : 'hint'} data-test="assemble-notice">
          {t.words(s.notice.text)}
        </p>
      )}
    </aside>
  )
}

const clamp = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v))

/** A side of the cut: "+Z side", or "Arrow side" off the axes. */
function sideWords(t: ReturnType<typeof useT>, plus: boolean, axis: PlaneAxis | null): string {
  if (axis) return t('assemble.side.axis', { sign: plus ? '+' : '−', axis: axis.toUpperCase() })
  return t(plus ? 'assemble.side.arrow' : 'assemble.side.back')
}

/** How large the model is: in per cent of its size as loaded, or by any of
 *  its three sizes, the others going along. */
function ScaleGroup({ busy }: { busy: boolean }) {
  const t = useT()
  const pieces = useAssemble((s) => s.pieces)
  const scale = useAssemble((s) => s.scale)
  const cut = useAssemble((s) => s.nextId > 2)
  const { min, max } = boxOfAll(pieces)
  return (
    <div className="group" data-test="assemble-scale-group">
      <div className="sec-head">
        {t('assemble.scale.name')}
        <InfoDot title={t('assemble.scale.name')}>
          <p>{t('assemble.scale.info')}</p>
        </InfoDot>
      </div>
      <NumberField label={t('assemble.scale.percent')} testId="assemble-scale" unit="%" value={percentOf(scale)} step={5} min={SCALE_RANGE.min * 100} disabled={busy} onCommit={(v) => scaleTo(v / 100)} />
      {AXES.map((axis, k) => {
        const size = max[k] - min[k]
        return (
          <NumberField
            key={axis}
            label={t('assemble.scale.size', { axis: axis.toUpperCase() })}
            testId={`assemble-scale-${axis}`}
            kind="length"
            value={Math.round(size * 100) / 100}
            step={1}
            min={0.01}
            disabled={busy || !(size > 0)}
            onCommit={(v) => scaleTo((scale * v) / size)}
          />
        )
      })}
      {cut && <p className="hint">{t('assemble.scale.cut')}</p>}
    </div>
  )
}

/** How thin a joint's rings should be at the least: advice, not a bound. */
function ThinnestAdvised({ size, hinge }: { size: number; hinge: boolean }) {
  const t = useT()
  const len = useLength()
  const least = len.fmt(FLEX_SIZE.advised, 1)
  const thin = size < FLEX_SIZE.advised - 1e-9
  return (
    <p className={thin ? 'hint assemble-bad' : 'hint'} data-test="assemble-flex-advised">
      {thin ? t(hinge ? 'assemble.flex.size.hinge.thin' : 'assemble.flex.size.thin', { least }) : t('assemble.flex.size.advised', { least })}
    </p>
  )
}

/** The room a flexible joint needs, and what would give it that. */
function RoomNeeded({ room, busy, hinge, span }: { room: JointRoom; busy: boolean; hinge: boolean; span: FlexSpan }) {
  const t = useT()
  const len = useLength()
  const scale = useAssemble((s) => s.scale)
  // Rounded up, or it would fall short.
  const to = room.grow === null ? null : Math.ceil(scale * room.grow * 100)
  return (
    <>
      <p className={room.fits ? 'hint' : 'hint assemble-bad'} data-test="assemble-flex-room">
        {hinge
          ? t(`assemble.flex.needs.hinge.${span}`, { across: len.fmt(room.across, 1), high: len.fmt(room.high, 1), depth: len.fmt(room.depth, 1) })
          : t(`assemble.flex.needs.${span}`, { across: len.fmt(room.across, 1), depth: len.fmt(room.depth, 1) })}
        {!room.fits && <> {room.has > 0 ? hinge ? t('assemble.flex.has.hinge', { across: len.fmt(room.has, 1), high: len.fmt((room.has * room.high) / room.across, 1) }) : t('assemble.flex.has', { across: len.fmt(room.has, 1) }) : t('assemble.flex.hasNone')}</>}
      </p>
      {to !== null && to <= SCALE_RANGE.max * 100 && (
        <div className="assemble-row">
          <button data-test="assemble-flex-grow" disabled={busy} onClick={() => scaleTo(to / 100)} title={t('assemble.flex.grow.title')}>
            {t('assemble.flex.grow', { n: to })}
          </button>
        </div>
      )}
    </>
  )
}

function PlaneFields({ busy }: { busy: boolean }) {
  const t = useT()
  const s = useAssemble()
  const piece = selectedPiece()
  const n = planeNormal(s.planeAxis, s.planeTiltA, s.planeTiltB)
  const reach = piece ? reachAlong(piece.mesh, n) : { low: -1, high: 1 }
  const other = AXES.filter((a) => a !== s.planeAxis).map((a) => a.toUpperCase())
  return (
    <>
      <div className="field">
        <span>{t('assemble.plane.across')}</span>
        <div className="moderow" role="radiogroup" aria-label={t('assemble.plane.across')}>
          {AXES.map((a) => (
            <button key={a} role="radio" aria-checked={s.planeAxis === a} className={s.planeAxis === a ? 'on' : undefined} data-test={`assemble-axis-${a}`} disabled={busy} onClick={() => s.setPlane({ planeAxis: a })}>
              {a.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>{t('assemble.plane.shift')}</span>
        <input
          className="slider"
          type="range"
          min={reach.low}
          max={reach.high}
          step={(reach.high - reach.low) / 1000 || 0.01}
          value={s.planeShift}
          aria-label={t('assemble.plane.shift')}
          data-test="assemble-shift-slider"
          disabled={busy}
          onChange={(e) => s.setPlane({ planeShift: Number(e.target.value) })}
        />
      </label>
      <NumberField label={t('assemble.plane.shift.field')} testId="assemble-shift" kind="length" value={s.planeShift} step={0.1} min={-1e6} disabled={busy} hint={t('assemble.plane.shift.hint')} onCommit={(v) => s.setPlane({ planeShift: v })} />
      <NumberField label={t('assemble.plane.tilt', { axis: other[0] })} testId="assemble-tilt-a" unit="°" value={s.planeTiltA} step={1} min={-TILT_RANGE} disabled={busy} onCommit={(v) => s.setPlane({ planeTiltA: Math.max(-TILT_RANGE, Math.min(TILT_RANGE, v)) })} />
      <NumberField label={t('assemble.plane.tilt', { axis: other[1] })} testId="assemble-tilt-b" unit="°" value={s.planeTiltB} step={1} min={-TILT_RANGE} disabled={busy} onCommit={(v) => s.setPlane({ planeTiltB: Math.max(-TILT_RANGE, Math.min(TILT_RANGE, v)) })} />
      <p className="hint">{t('assemble.plane.click')}</p>
    </>
  )
}

function RingFields({ busy }: { busy: boolean }) {
  const t = useT()
  const s = useAssemble()
  return (
    <>
      <p className="hint" data-test="assemble-ring-state">
        {s.ringClosed ? t('assemble.ring.closed', { n: s.ringStops.length }) : s.ringStops.length === 0 ? t('assemble.ring.start') : t('assemble.ring.going', { n: s.ringStops.length })}
      </p>
      <div className="assemble-row">
        {!s.ringClosed && (
          <button data-test="assemble-ring-close" disabled={busy || s.ringStops.length < 2} onClick={s.closeRing} title={t('assemble.ring.close.title')}>
            {t('assemble.ring.close')}
          </button>
        )}
        <button data-test="assemble-ring-back" disabled={busy || s.ringStops.length === 0} onClick={s.dropStop}>
          {t(s.ringClosed ? 'assemble.ring.open' : 'assemble.ring.back')}
        </button>
        <button data-test="assemble-ring-clear" disabled={busy || s.ringStops.length === 0} onClick={s.clearCut}>
          {t('assemble.ring.clear')}
        </button>
      </div>
    </>
  )
}
