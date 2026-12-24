// SPDX-License-Identifier: AGPL-3.0-only
// The Rig faceplate: the model, the skeleton placed in it and the joint in
// hand, what stays still, the pose, and the posed model out.

import { useState } from 'react'
import { useLength } from '../../../src/app/useUnits'
import { SCAN_ACCEPT } from '../../../src/core/formats'
import { brushRange, useMark } from '../../../src/state/markStore'
import { useStore } from '../../../src/state/store'
import { Icon } from '../../../src/ui/icons'
import { InfoDot } from '../../../src/ui/InfoDot'
import { BrushNumber, BrushSlider } from '../../../src/ui/MarkTools'
import { ModelSlot } from '../../../src/ui/ModelSlot'
import { NumberField } from '../../../src/ui/NumberField'
import type { Vec3 } from '../../../src/core/types'
import { canCut, clearFixed, clearSkeleton, cutPosed, exportPosed, removeJoint, resetPose, setAngles, setSoft, setStiff, splitBone, straighten, takeBack, paintColour, turnOf } from '../app/rigActions'
import { canTurn, jointOf, toAngles } from '../core/skeleton'
import { MOST_LIMBS } from '../core/suggest'
import { isPosed, PART_SHARE, useRig } from '../state/rigStore'
import { useT } from '../useT'

const AXES = ['X', 'Y', 'Z'] as const

export function RigPanel({ onOpenScan, onSuggest, onMirror }: { onOpenScan: (f: File) => void; onSuggest: (limbs: number | null) => void; onMirror: (on: boolean) => void }) {
  const t = useT()
  const scanName = useStore((s) => s.fileName)
  const scanTriangles = useStore((s) => s.triangleCount)
  const scanBusy = useStore((s) => s.busy)
  const scanColors = useStore((s) => s.scanColors)
  const { mesh, palette, joints, pose, selected, mode, one, busy: working, clashes, notice, lent, fixed, soft, limbs, mirror, asking } = useRig()
  const busy = working || scanBusy || asking !== null
  const joint = jointOf(joints, selected)
  const turns = joint !== undefined && canTurn(joints, joint.id)
  const posable = joints.some((j) => canTurn(joints, j.id))
  const posed = isPosed(pose)

  return (
    <aside className="panel rig-panel">
      <div className="group">
        <div className="sec-head">{t('panel.model')}</div>
        <ModelSlot role="Scan" name={scanName} detail={t('rig.model.triangles', { n: scanTriangles })} dotColor="#8b9099" busy={busy} accept={SCAN_ACCEPT} onOpen={onOpenScan} />
        {mesh && !palette && scanColors && (
          <p className="hint" data-test="rig-no-colours">
            {t('rig.model.colours')}
          </p>
        )}
      </div>

      {mesh && (
        <div className="group" data-test="rig-skeleton">
          <div className="sec-head">
            {t('rig.skeleton.name')}
            <InfoDot title={t('rig.skeleton.name')}>
              <p>{t.rich('rig.skeleton.info.suggest')}</p>
              <p>{t.rich('rig.skeleton.info.place')}</p>
              <p>{t.rich('rig.skeleton.info.branch')}</p>
              <p>{t.rich('rig.skeleton.info.mirror')}</p>
              <p>{t.rich('rig.skeleton.info.fix')}</p>
              <p>{t.rich('rig.skeleton.info.pose')}</p>
              <p>{t('rig.skeleton.info.touching')}</p>
            </InfoDot>
          </div>
          <div className="moderow rig-three" role="radiogroup" aria-label={t('rig.skeleton.name')}>
            {(['build', 'fix', 'pose'] as const).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={mode === m}
                className={mode === m ? 'on' : undefined}
                data-test={`rig-mode-${m}`}
                disabled={busy || (m === 'pose' && !posable)}
                onClick={() => useRig.setState({ mode: m, notice: null })}
              >
                {t(`rig.mode.${m}`)}
              </button>
            ))}
          </div>
          {mode !== 'fix' && !working && (
            <label className="checkrow" title={t('rig.mirror.title')}>
              <input type="checkbox" data-test="rig-mirror" checked={mirror} disabled={busy} onChange={(e) => onMirror(e.target.checked)} />
              <span>{t('rig.mirror')}</span>
            </label>
          )}
          {mode === 'build' ? (
            <>
              <div className="toolrow">
                <button className={joints.length === 0 ? 'primary' : undefined} data-test="rig-suggest" disabled={busy} onClick={() => onSuggest(null)} title={t('rig.suggest.title')}>
                  {t(working ? 'rig.suggest.working' : 'rig.suggest')}
                </button>
              </div>
              {limbs !== null && joints.length > 0 && (
                <NumberField
                  label={t('rig.suggest.limbs')}
                  testId="rig-limbs"
                  unit=""
                  value={limbs}
                  step={1}
                  min={1}
                  disabled={busy}
                  onCommit={(v) => onSuggest(Math.max(1, Math.min(MOST_LIMBS, Math.round(v))))}
                />
              )}
              <p className="hint" data-test="rig-hint">
                {t(joints.length === 0 ? 'rig.build.first' : !posable ? 'rig.build.next' : 'rig.build.more')}
              </p>
              <div className="toolrow">
                <button data-test="rig-split" disabled={busy || joint?.parent == null} onClick={() => splitBone(joint!.id)} title={t('rig.build.split.title')}>
                  {t('rig.build.split')}
                </button>
                <button data-test="rig-remove" disabled={busy || !joint} onClick={() => removeJoint(joint!.id)} title={t('rig.build.remove.title')}>
                  {t('rig.build.remove')}
                </button>
                <button data-test="rig-clear" disabled={busy || joints.length === 0} onClick={clearSkeleton}>
                  {t('rig.build.clear')}
                </button>
              </div>
            </>
          ) : mode === 'fix' ? (
            <FixTools busy={busy} />
          ) : working ? (
            <p className="hint" data-test="rig-working">
              <span className="spinner" /> {t('rig.pose.working')}
            </p>
          ) : (
            <>
              <div className="field">
                <span>{t('rig.pose.drag')}</span>
                <div className="moderow" role="radiogroup" aria-label={t('rig.pose.drag')}>
                  {([false, true] as const).map((v) => (
                    <button key={String(v)} role="radio" aria-checked={one === v} className={one === v ? 'on' : undefined} data-test={v ? 'rig-drag-one' : 'rig-drag-limb'} onClick={() => useRig.setState({ one: v })}>
                      {t(v ? 'rig.pose.one' : 'rig.pose.limb')}
                    </button>
                  ))}
                </div>
              </div>
              <p className="hint">{t('rig.pose.hint')}</p>
              {fixed && (
                <>
                  <p className="hint" data-test="rig-fixed-on">
                    {t('rig.fix.on')}
                  </p>
                  <Share label={t('rig.fix.soft')} title={t('rig.fix.soft.title')} testId="rig-soft" value={soft} busy={busy} onSet={setSoft} />
                </>
              )}
            </>
          )}
        </div>
      )}

      {mesh && joint && mode !== 'fix' && !working && (
        <div className="group" data-test="rig-joint">
          <div className="sec-head">{t('rig.joint.name')}</div>
          {turns ? (
            <>
              <Share key={joint.id} label={t('rig.joint.stiff')} title={t('rig.joint.stiff.title')} testId="rig-stiff" value={joint.stiff} busy={busy} onSet={(v) => setStiff(joint.id, v)} />
              {mode === 'pose' && (
                <>
                  {AXES.map((axis, k) => {
                    const angles = toAngles(turnOf(pose, joint.id)).map((a) => Math.round(a * 10) / 10 + 0) as Vec3
                    return (
                      <NumberField
                        key={axis}
                        label={t('rig.joint.turn', { axis })}
                        testId={`rig-turn-${axis.toLowerCase()}`}
                        unit="°"
                        value={angles[k]}
                        step={5}
                        min={-180}
                        disabled={busy}
                        onCommit={(v) => setAngles(joint.id, angles.map((a, i) => (i === k ? Math.max(-180, Math.min(180, v)) : a)) as Vec3)}
                      />
                    )
                  })}
                  <div className="toolrow">
                    <button data-test="rig-straighten" disabled={busy || !pose[joint.id]} onClick={() => straighten(joint.id)}>
                      {t('rig.joint.straighten')}
                    </button>
                  </div>
                </>
              )}
            </>
          ) : (
            <p className="hint">{t(joint.parent === null ? 'rig.joint.first' : 'rig.joint.tip')}</p>
          )}
        </div>
      )}

      {mesh && posable && (
        <div className="group" data-test="rig-out">
          <div className="sec-head">{t('rig.out.name')}</div>
          <div className="toolrow">
            <button data-test="rig-reset" disabled={busy || !posed} onClick={resetPose} title={t('rig.out.reset.title')}>
              {t('rig.out.reset')}
            </button>
            <button className="primary" data-test="rig-export" disabled={busy || mode !== 'pose'} onClick={() => void exportPosed()} title={t('rig.out.export.title')}>
              {t('rig.out.export')}
            </button>
          </div>
          {canCut() && (
            <div className="toolrow">
              <button data-test="rig-cut" disabled={busy || mode !== 'pose'} onClick={cutPosed} title={t('rig.out.cut.title')}>
                {t('rig.out.cut')}
              </button>
            </div>
          )}
          {mode !== 'pose' && <p className="hint">{t('rig.out.poseFirst')}</p>}
          {lent && (
            <p className="hint" data-test="rig-lent">
              {t('rig.out.lent')}{' '}
              <button className="rig-link" onClick={takeBack}>
                {t('rig.out.takeBack')}
              </button>
            </p>
          )}
          {mode === 'pose' && clashes && clashes.length > 0 && (
            <p className="hint rig-bad" data-test="rig-clashes">
              {t('rig.out.clashes')}
            </p>
          )}
        </div>
      )}

      {notice && (
        <p className={notice.bad ? 'hint rig-bad' : 'hint'} data-test="rig-notice">
          {t.words(notice.text)}
        </p>
      )}
    </aside>
  )
}

const TOOLS = [
  { id: 'brush', icon: 'markBrush' },
  { id: 'part', icon: 'islands' },
  { id: 'fill', icon: 'fillHoles' },
] as const

/** Painting what stays still, with the tools Colourise paints with. */
function FixTools({ busy }: { busy: boolean }) {
  const t = useT()
  const len = useLength()
  const { tool, erase, soft, partShare, fixed, paintFor, selected, joints } = useRig()
  // The first joint never moves: what goes with it stays still.
  const forJoint = paintFor === 'joint' && selected !== null && jointOf(joints, selected)?.parent !== null
  const modelSize = useStore((s) => s.modelSize)
  const diameter = useMark((s) => s.diameter)
  const setDiameter = useMark((s) => s.setDiameter)
  const lo = Math.log(PART_SHARE.min), hi = Math.log(PART_SHARE.max)
  return (
    <>
      <div className="moderow" role="radiogroup" aria-label={t('rig.fix.for')}>
        {(['still', 'joint'] as const).map((f) => (
          <button
            key={f}
            role="radio"
            aria-checked={paintFor === f}
            className={paintFor === f ? 'withicon on' : 'withicon'}
            data-test={`rig-for-${f}`}
            disabled={f === 'joint' && joints.length < 2}
            title={t(`rig.fix.for.${f}.title`)}
            onClick={() => useRig.setState({ paintFor: f })}
          >
            <span className="rig-dot" style={{ background: f === 'still' ? paintColour(0) : forJoint ? paintColour(selected!) : 'transparent' }} />
            {t(`rig.fix.for.${f}`)}
          </button>
        ))}
      </div>
      {paintFor === 'joint' && (
        <p className="hint" data-test="rig-for-hint">
          {t(forJoint ? 'rig.fix.for.other' : 'rig.fix.for.choose')}
        </p>
      )}
      <div className="moderow rig-three" role="radiogroup" aria-label={t('rig.fix.tool')}>
        {TOOLS.map(({ id, icon }) => (
          <button key={id} role="radio" aria-checked={tool === id} className={tool === id ? 'withicon on' : 'withicon'} data-test={`rig-fix-${id}`} title={t(`rig.fix.${id}.title`)} onClick={() => useRig.setState({ tool: id })}>
            <Icon name={icon} size={16} />
            {t(`rig.fix.${id}`)}
          </button>
        ))}
      </div>
      {tool === 'brush' && (
        <>
          <label className="field">
            <span>{t('mark.brush.size', { unit: len.word() })}</span>
            <BrushNumber diameter={diameter} setDiameter={setDiameter} testId="rig-brush-diameter" />
          </label>
          <BrushSlider diameter={diameter} setDiameter={setDiameter} brush={brushRange(modelSize)} />
        </>
      )}
      {tool === 'part' && (
        <Share label={t('rig.fix.seams')} title={t('rig.fix.seams.title')} testId="rig-fix-seams" value={(Math.log(partShare) - lo) / (hi - lo)} busy={busy} onSet={(v) => useRig.setState({ partShare: Math.exp(lo + v * (hi - lo)) })} />
      )}
      <label className="checkrow">
        <input type="checkbox" data-test="rig-fix-erase" checked={erase} onChange={(e) => useRig.setState({ erase: e.target.checked })} />
        <span>{t('rig.fix.erase')}</span>
      </label>
      <p className="hint">{t(tool === 'brush' ? 'rig.fix.hint' : 'rig.fix.hint.click')}</p>
      <Share label={t('rig.fix.soft')} title={t('rig.fix.soft.title')} testId="rig-soft" value={soft} busy={busy} onSet={setSoft} />
      <div className="toolrow">
        <button data-test="rig-fix-clear" disabled={busy || !fixed} onClick={clearFixed}>
          {t('rig.fix.clear')}
        </button>
      </div>
    </>
  )
}

/** A share slid freely and set once let go: one step, not a hundred. */
function Share({ label, title, testId, value, busy, onSet }: { label: string; title: string; testId: string; value: number; busy: boolean; onSet: (share: number) => void }) {
  const [sliding, setSliding] = useState<number | null>(null)
  const settle = () => {
    if (sliding !== null) onSet(sliding / 100)
    setSliding(null)
  }
  return (
    <label className="field" title={title}>
      <span>{label}</span>
      <input
        className="slider"
        type="range"
        min={0}
        max={100}
        value={sliding ?? Math.round(value * 100)}
        aria-label={label}
        data-test={testId}
        disabled={busy}
        onChange={(e) => setSliding(Number(e.target.value))}
        onPointerUp={settle}
        onKeyUp={settle}
        onBlur={settle}
      />
    </label>
  )
}
