// SPDX-License-Identifier: AGPL-3.0-only
// What the workspace's model slot opens: a picture becomes a flat plate
// painted from it (app/imagePlate.ts); anything else opens as the scan, as
// the app would.
//
// A scan whose file is a coloured 3MF — opened here, dropped on the window
// or open since before — has its colours read with the scan's paint
// (core/importColours.ts), whichever workspace is open, and is painted in
// them at once: they are the palette and the paint to go on with, here and
// in the workspaces the paint is lent to, and can be brought down to as many
// as there are filaments (core/fileColours.ts). Cleared, the model can take
// them again.

import type { PluginHost } from '../../../src/plugins/api'
import { extensionOf } from '../../../src/core/formats'
import { parse3MF } from '../../../src/core/parsers/threemf'
import { historyAction, withoutHistory } from '../../../src/state/historyStore'
import { useStore } from '../../../src/state/store'
import { wordsOf } from '../../../src/i18n'
import { fileColours, layFileColours } from '../core/fileColours'
import { matchColours } from '../core/importColours'
import type { TrianglePaint } from '../../../src/paint/trianglePaint'
import { MARK_FALLBACK, useColorize } from '../state/colorizeStore'
import { step } from './colorizeHistory'
import { fileInks, mostFileColours, plateFromImage } from './imagePlate'
import { msg } from '../words'

/** The pictures a browser reads that a plate is made of. */
export const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
export const PICTURE_ACCEPT = PICTURE_TYPES.map((e) => '.' + e).join(',')
const isPictureFile = (name: string) => PICTURE_TYPES.includes(extensionOf(name))

let filesRead = 0

/** Open a file from the workspace's model slot. */
export async function openInWorkspace(host: PluginHost, file: File): Promise<void> {
  if (isPictureFile(file.name)) return plateFromImage(host, file)
  await host.openScan(file)
}

/** Whether the scan's own file is of the kind whose colours are read. */
export const mayBeColoured = (host: PluginHost): boolean => extensionOf(host.sources.current.scan?.name ?? '') === '3mf'

/** Read the colours of the scan's own file, if it is a coloured 3MF, and
 *  paint the model in them: how it was opened, not a step of the undo
 *  history. A scan already painted, or left bare on purpose — a project's,
 *  or one an undo brought back — stays as it is, but can take them again. */
export async function readScanColours(host: PluginHost, paint: TrianglePaint): Promise<void> {
  const source = host.sources.current.scan
  if (!source || !mayBeColoured(host)) return
  try {
    const parsed = parse3MF(await source.file.arrayBuffer())
    if (!parsed.triangleColors || !parsed.indices) return
    // What ScanRuler writes for a bare triangle stays bare.
    const bare = parseInt(MARK_FALLBACK.slice(1), 16)
    const colours = parsed.triangleColors.map((c) => (c === bare ? -1 : c))
    const match = matchColours({ positions: parsed.positions, indices: parsed.indices, colours }, paint.vertexPositions(), paint.indices)
    const file = fileColours(`file:${++filesRead}`, match.colours, paint.vertexPositions(), paint.indices)
    // Another scan may have taken its place while the file was read.
    if (!file || useColorize.getState().paint !== paint) return
    useColorize.setState({ fileColours: { ...file, found: match.found, missed: match.coloured - match.found } })
    if (!useColorize.getState().fileTake || paint.painted) return
    withoutHistory(takeFileColours)
    useColorize.setState((s) => ({ asOpened: { paint: s.saved, palette: s.palette } }))
  } catch (e) {
    useStore.getState().setError(msg('colorize.import.failed', { why: wordsOf(e) }))
  }
}

/** Paint the model in its file's colours, the palette theirs: all of them,
 *  or as many as a model is painted in. One step of the undo history. */
export function takeFileColours(): void {
  const { fileColours: file, paint } = useColorize.getState()
  if (!file || !paint) return
  const inks = fileInks(file, mostFileColours(file))
  historyAction(step(msg('colorize.history.import')), () => {
    paint.clear()
    layFileColours(paint, file, inks, inks.of.map((i) => i + 1))
    useColorize.setState({ palette: [...inks.colours], plate: inks, active: 0, erase: false })
    useColorize.getState().changed()
    useColorize.getState().commit()
  })
  const { found: n, missed } = file
  useStore
    .getState()
    .setStatus(missed > 0 ? msg('colorize.import.partly', { n, missed, colours: inks.colours.length }) : msg('colorize.import.done', { n, colours: inks.colours.length }))
}