// SPDX-License-Identifier: AGPL-3.0-only
// The painted scan out of the workspace as a 3MF, its triangles in the
// colours painted on them, in the pose the scan is shown in — for a slicer
// that prints in more than one colour. The pose comes the way it does for
// the scan's own export (src/app/exports.ts): a datum alignment is in the
// vertices already, the deviation best fit is put on here.

import type { SceneManager } from '../../../src/viewer/SceneManager'
import { exportStem, runExport, saveBuilt, type BuiltFile } from '../../../src/app/exports'
import { useDeviation } from '../../../src/state/deviationStore'
import { useStore } from '../../../src/state/store'
import { buildColour3mf } from '../core/colour3mf'
import { buildColourObj } from '../core/colourObj'
import { paintedMesh } from '../core/paintedMesh'
import { MARK_FALLBACK, useColorize } from '../state/colorizeStore'
import { msg } from '../words'

/** The painted scan as a 3MF, or the OBJ chosen instead; null with no
 *  scan, or nothing painted. */
export function buildColouredMesh(scene: SceneManager | null): BuiltFile | null {
  const { paint, palette } = useColorize.getState()
  const store = useStore.getState()
  if (!paint?.painted || !store.fileName) return null
  // The vertices as the viewport holds them now, in the paint's numbering.
  const shown = scene?.scanMesh()?.positions
  const positions = shown && shown.length === paint.vertexPositions().length ? shown : paint.vertexPositions()
  const mesh = paintedMesh(paint, positions)
  const align = useDeviation.getState().align
  const stem = exportStem()
  const format = useColorize.getState().exportFormat
  const transform = align?.transform ?? null
  // i18n-ok: the name and title written into the file
  const title = `3dPPP painted model - ${stem}`
  const file =
    format === 'obj'
      ? buildColourObj(mesh, palette, MARK_FALLBACK, transform, title)
      : // i18n-ok: the object's name written into the file
        buildColour3mf(mesh, palette, MARK_FALLBACK, transform, `${stem} colours`, title)
  const moved = align !== null || store.appliedAlignment !== null
  const name = `${stem}-colours${moved ? '-aligned' : ''}.${format}`
  return {
    name,
    mimeType: format === 'obj' ? 'model/obj' : 'model/3mf',
    bytes: file.bytes,
    status: msg('colorize.export.done', { file: name, triangles: msg('number.count', { n: file.triangles }) }),
  }
}

/** Hand the painted scan over as a 3MF — see buildColouredMesh. */
export const exportColours = (scene: SceneManager | null) => runExport(async () => saveBuilt(buildColouredMesh(scene)))
