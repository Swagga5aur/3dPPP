// SPDX-License-Identifier: AGPL-3.0-only
// Settings — the instrument's own: how it looks, how it is driven, how
// heavily it draws, and whether it guides. One dialog for everything that is
// a property of the operator rather than of the part on screen, opened from
// the top bar and remembered per browser; nothing in it is saved with a
// project. The ways of *looking* at a part — see-through, mesh, back faces —
// are not here: those change with the job in hand and live on the view bar,
// in the corner of the stage.

import { useSyncExternalStore } from 'react'
import { CREASE_ANGLE_DEG, CREASE_ANGLE_MAX, CREASE_ANGLE_MIN, CREASE_ANGLE_STEP, type CreaseMode } from '../core/geometry/crease'
import { MESH_UNITS, type MeshUnits } from '../core/meshUnits'
import { DISPLAY_UNITS } from '../core/units'
import { LANGUAGES, setLanguage } from '../i18n/languages'
import { useLanguage, useT } from '../i18n/react'
import { useHintPrefs } from '../state/hintStore'
import { UI_THEMES, usePrefs } from '../state/prefsStore'
import { useStore } from '../state/store'
import { LINE_MAX, LINE_MIN, LINE_STEP } from '../viewer/lineWidths'
import { MARK_SIZE_MAX, MARK_SIZE_MIN, MARK_SIZE_STEP } from '../viewer/markSize'
import { SCHEMES, schemeById } from '../viewer/navSchemes'
import {
  SPACE_MOUSE_SPEED_MAX,
  SPACE_MOUSE_SPEED_MIN,
  SPACE_MOUSE_SPEED_STEP,
  spaceMouseName,
  watchSpaceMouse,
  type SpaceMouseAxisId,
} from '../viewer/spaceMouse'
import { VIEW_THEMES, themeById } from '../viewer/viewThemes'
import { useModal } from './modalFocus'

/** The puck's six motions by 3Dconnexion's names, in the order its trainer
 *  walks through them. */
const PUCK_AXES: SpaceMouseAxisId[] = ['tx', 'tz', 'ty', 'rx', 'rz', 'ry']

export function SettingsModal() {
  const open = usePrefs((s) => s.settingsOpen)
  const close = usePrefs((s) => s.openSettings)
  const uiTheme = usePrefs((s) => s.uiTheme)
  const setUiTheme = usePrefs((s) => s.setUiTheme)
  const sectionLines = usePrefs((s) => s.sectionLines)
  const markSize = usePrefs((s) => s.markSize)
  const t = useT()
  const lang = useLanguage()
  const setMarkSize = usePrefs((s) => s.setMarkSize)
  const setSectionLines = usePrefs((s) => s.setSectionLines)
  const edgeLines = usePrefs((s) => s.edgeLines)
  const setEdgeLines = usePrefs((s) => s.setEdgeLines)
  const askStlUnits = usePrefs((s) => s.askStlUnits)
  const setAskStlUnits = usePrefs((s) => s.setAskStlUnits)
  const saveRevisions = usePrefs((s) => s.saveRevisions)
  const setSaveRevisions = usePrefs((s) => s.setSaveRevisions)
  const stlUnits = usePrefs((s) => s.stlUnits)
  const units = usePrefs((s) => s.units)
  const setUnits = usePrefs((s) => s.setUnits)
  const setStlUnits = usePrefs((s) => s.setStlUnits)
  const navScheme = useStore((s) => s.navScheme)
  const setNavScheme = useStore((s) => s.setNavScheme)
  const viewTheme = useStore((s) => s.viewTheme)
  const setViewTheme = useStore((s) => s.setViewTheme)
  const creaseMode = useStore((s) => s.creaseMode)
  const setCreaseMode = useStore((s) => s.setCreaseMode)
  const creaseAngle = useStore((s) => s.creaseAngle)
  const setCreaseAngle = useStore((s) => s.setCreaseAngle)
  const hintsOn = useHintPrefs((s) => s.on)
  const setHintsOn = useHintPrefs((s) => s.setOn)
  const puck = useSyncExternalStore(watchSpaceMouse, spaceMouseName)
  const puckSeen = usePrefs((s) => s.spaceMouseSeen)
  const puckSpeed = usePrefs((s) => s.spaceMouseSpeed)
  const setPuckSpeed = usePrefs((s) => s.setSpaceMouseSpeed)
  const puckReverse = usePrefs((s) => s.spaceMouseReverse)
  const setPuckReversed = usePrefs((s) => s.setSpaceMouseReversed)

  // Escape closes it, and never reaches the workspace, whose Escape would
  // discard the draft behind. With another dialog up over it, the key is
  // that one's: modalFocus gives it to the dialog on top.
  const dialog = useModal(open, () => close(false))

  if (!open) return null
  const scheme = schemeById(navScheme)
  const theme = themeById(viewTheme)
  return (
    <div className="modalback" onClick={() => close(false)}>
      <div
        ref={dialog}
        className="modal settings"
        data-test="settings-modal"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modalhead">
          <h2 id="settings-title">{t('settings.title')}</h2>
          <button
            className="x"
            data-test="settings-close"
            onClick={() => close(false)}
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>
        <p className="dim">{t('settings.intro')}</p>

        <h3>{t('settings.language')}</h3>
        <div className="setting">
          <span id="language-label">{t('settings.language.label')}</span>
          <select
            data-test="language"
            aria-labelledby="language-label"
            value={lang}
            onChange={(e) => void setLanguage(e.target.value)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id} lang={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <small>
            {t('settings.language.note')}
            {LANGUAGES.find((l) => l.id === lang)?.partial && ` ${t('settings.language.partial')}`}
          </small>
        </div>

        <h3>{t('settings.units')}</h3>
        <div className="setting">
          <span id="units-label">{t('settings.units.label')}</span>
          <div className="keys" role="radiogroup" aria-labelledby="units-label">
            {DISPLAY_UNITS.map((u) => (
              <button
                key={u.id}
                role="radio"
                aria-checked={units === u.id}
                className={units === u.id ? 'on' : undefined}
                data-test={`units-${u.id}`}
                onClick={() => setUnits(u.id)}
              >
                {t(`units.name.${u.id}`)}
              </button>
            ))}
          </div>
          <small>{t('settings.units.note')}</small>
        </div>

        <h3>{t('settings.appearance')}</h3>
        <div className="setting">
          <span id="uitheme-label">{t('settings.uiTheme')}</span>
          <div className="keys" role="radiogroup" aria-labelledby="uitheme-label">
            {UI_THEMES.map((u) => (
              <button
                key={u.id}
                role="radio"
                aria-checked={uiTheme === u.id}
                className={uiTheme === u.id ? 'on' : undefined}
                data-test={`ui-theme-${u.id}`}
                onClick={() => setUiTheme(u.id)}
              >
                {t.words(u.label)}
              </button>
            ))}
          </div>
          <small>{t.rich('settings.uiTheme.note')}</small>
        </div>
        <div className="setting">
          <label htmlFor="viewtheme">{t('settings.viewTheme')}</label>
          <select
            id="viewtheme"
            data-test="view-theme"
            value={theme.id}
            onChange={(e) => setViewTheme(e.target.value)}
          >
            {VIEW_THEMES.map((v) => (
              <option key={v.id} value={v.id}>
                {t.words(v.label)}
              </option>
            ))}
          </select>
          <small>{t('settings.viewTheme.note', { hint: theme.hint })}</small>
        </div>
        <div className="setting">
          <label htmlFor="crease">{t('settings.crease')}</label>
          <select
            id="crease"
            data-test="crease-mode"
            value={creaseMode}
            onChange={(e) => setCreaseMode(e.target.value as CreaseMode)}
          >
            <option value="on">{t('settings.crease.on')}</option>
            <option value="auto">{t('settings.crease.auto')}</option>
            <option value="off">{t('settings.crease.off')}</option>
          </select>
          <label htmlFor="creaseangle">{t('settings.crease.from')}</label>
          <div className="range">
            <input
              id="creaseangle"
              data-test="crease-angle"
              type="range"
              min={CREASE_ANGLE_MIN}
              max={CREASE_ANGLE_MAX}
              step={CREASE_ANGLE_STEP}
              value={creaseAngle}
              disabled={creaseMode === 'off'}
              onChange={(e) => setCreaseAngle(Number(e.target.value))}
            />
            <output htmlFor="creaseangle">{creaseAngle}°</output>
          </div>
          <small>{t.rich('settings.crease.note', { deg: CREASE_ANGLE_DEG })}</small>
        </div>

        <h3>{t('settings.navigation')}</h3>
        <div className="setting">
          <label htmlFor="navscheme">{t('settings.nav.scheme')}</label>
          <select id="navscheme" value={scheme.id} onChange={(e) => setNavScheme(e.target.value)}>
            {SCHEMES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <small className="navhint">{t.words(scheme.hint)}</small>
          <small>{t.rich('settings.nav.spacemouse')}</small>
        </div>
        {(puck !== null || puckSeen) && (
          <>
            <div className="setting" data-test="spacemouse-settings">
              <label htmlFor="puckspeed">{t('settings.puck.speed')}</label>
              <div className="range">
                <input
                  id="puckspeed"
                  data-test="spacemouse-speed"
                  type="range"
                  min={SPACE_MOUSE_SPEED_MIN}
                  max={SPACE_MOUSE_SPEED_MAX}
                  step={SPACE_MOUSE_SPEED_STEP}
                  value={puckSpeed}
                  onChange={(e) => setPuckSpeed(Number(e.target.value))}
                />
                <output htmlFor="puckspeed">{puckSpeed.toFixed(2)}×</output>
              </div>
              <small data-test="spacemouse-status">
                {puck !== null ? t.rich('settings.puck.connected', { name: puck.replace(/\s*\(.*\)$/, '') }) : t('settings.puck.notConnected')}
              </small>
            </div>
            <div className="setting puckaxes-row">
              <span>{t('settings.puck.reverse')}</span>
              <div className="puckaxes" role="group" aria-label={t('settings.puck.reverse.aria')}>
                {PUCK_AXES.map((axis) => {
                  const on = puckReverse.includes(axis)
                  return (
                    <button
                      key={axis}
                      type="button"
                      data-test={`spacemouse-reverse-${axis}`}
                      className={on ? 'on' : undefined}
                      aria-pressed={on}
                      onClick={() => setPuckReversed(axis, !on)}
                    >
                      {t(`settings.puck.axis.${axis}`)}
                    </button>
                  )
                })}
              </div>
              <small>{t('settings.puck.note')}</small>
            </div>
          </>
        )}

        <h3>{t('settings.files')}</h3>
        <label className="checkrow settings-check">
          <input
            type="checkbox"
            data-test="toggle-save-revisions"
            checked={saveRevisions}
            onChange={(e) => setSaveRevisions(e.target.checked)}
          />
          <span>{t.rich('settings.files.revisions')}</span>
        </label>
        <label className="checkrow settings-check">
          <input
            type="checkbox"
            data-test="toggle-ask-stl-units"
            checked={askStlUnits}
            onChange={(e) => setAskStlUnits(e.target.checked)}
          />
          <span>{t.rich('settings.files.askUnits')}</span>
        </label>
        <div className="setting">
          <label htmlFor="stlunits">{t('settings.files.stlUnits')}</label>
          <select
            id="stlunits"
            data-test="stl-units"
            value={stlUnits}
            onChange={(e) => setStlUnits(e.target.value as MeshUnits)}
          >
            {MESH_UNITS.map((u) => (
              <option key={u.id} value={u.id}>
                {t(`units.name.${u.id}`)}
              </option>
            ))}
          </select>
          <small>{t('settings.files.stlUnits.note')}</small>
        </div>

        <h3>{t('settings.lines')}</h3>
        <div className="setting">
          <label htmlFor="sectionlines">{t('settings.lines.section')}</label>
          <div className="range">
            <input
              id="sectionlines"
              data-test="section-lines"
              type="range"
              min={LINE_MIN}
              max={LINE_MAX}
              step={LINE_STEP}
              value={sectionLines}
              onChange={(e) => setSectionLines(Number(e.target.value))}
            />
            <output htmlFor="sectionlines">{t('settings.px', { value: sectionLines.toFixed(1) })}</output>
          </div>
          <small>{t('settings.lines.section.note')}</small>
        </div>
        <div className="setting">
          <label htmlFor="marksize">{t('settings.lines.marks')}</label>
          <div className="range">
            <input
              id="marksize"
              data-test="mark-size"
              type="range"
              min={MARK_SIZE_MIN}
              max={MARK_SIZE_MAX}
              step={MARK_SIZE_STEP}
              value={markSize}
              onChange={(e) => setMarkSize(Number(e.target.value))}
            />
            <output htmlFor="marksize">{markSize.toFixed(2)}×</output>
          </div>
          <small>{t('settings.lines.marks.note')}</small>
        </div>
        <div className="setting">
          <label htmlFor="edgelines">{t('settings.lines.edges')}</label>
          <div className="range">
            <input
              id="edgelines"
              data-test="edge-lines"
              type="range"
              min={LINE_MIN}
              max={LINE_MAX}
              step={LINE_STEP}
              value={edgeLines}
              onChange={(e) => setEdgeLines(Number(e.target.value))}
            />
            <output htmlFor="edgelines">{t('settings.px', { value: edgeLines.toFixed(1) })}</output>
          </div>
          <small>{t('settings.lines.edges.note')}</small>
        </div>

        <h3>{t('settings.guidance')}</h3>
        <label className="checkrow settings-check">
          <input
            type="checkbox"
            data-test="toggle-hints"
            checked={hintsOn}
            onChange={(e) => setHintsOn(e.target.checked)}
          />
          <span>{t.rich('settings.hints')}</span>
        </label>
      </div>
    </div>
  )
}
