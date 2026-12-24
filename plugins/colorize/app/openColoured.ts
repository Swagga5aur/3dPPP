// SPDX-License-Identifier: AGPL-3.0-only
// What the workspace's model slot opens: a picture becomes a flat plate
// painted from it (app/imagePlate.ts); anything else opens as the scan, as
// the app would.
//
// A scan whose file is a coloured 3MF — opened here, dropped on the window
// or open since before — has its colours read once the workspace reads the
// scan's paint (core/importColours.ts), and the panel asks what becomes of
// them: kept, they are the palette and the paint to go on with, brought down
// to as many as there are filaments (core/fileColours.ts); or the model is
// left bare, and they can still be taken later.

import type { PluginHost } from '../../../src/plugins/api'
import { extensionOf } from '../../../src/core/formats'
import { parse3MF } from '../../../src/core/parsers/threemf'
import { historyAction } from '../../../src/state/historyStore'
import { useStore } from '../../../src/state/store'
import { wordsOf } from '../../../src/i18n'
import { fileColours, layFileColours } from '../core/fileColours'
import { matchColours } from '../core/importColours'
import type { TrianglePaint } from '../../../src/paint/trianglePaint'
import { MARK_FALLBACK, useColorize } from '../state/colorizeStore'
import { step } from './colorizeHistory'
import { fileInks, plateFromImage } from './imagePlate'
import { msg } from '../words'

/** The pictures a browser reads that a plate is made of. */
export const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
export const PICTURE_ACCEPT = PICTURE_TYPES.map((e) => '.' + e).join(',')
const isPictureFile = (name: string) => PICTURE_TYPES.includes(extensionOf(name))

/** Every colour of a file is kept to begin with up to this many; one with
 *  more — a texture's worth — starts at FIRST_COLOURS. */
const ALL_COLOURS = 32
const FIRST_COLOURS = 16

let filesRead = 0

/** Open a file from the workspace's model slot. */
export async function openInWorkspace(host: PluginHost, file: File): Promise<void> {
  if (isPictureFile(file.name)) return plateFromImage(host, file)
  await host.openScan(file)
}

/** Read the colours of the scan's own file, if it is a coloured 3MF, and ask
 *  what becomes of them. A scan already painted — a project's — is not asked
 *  about, but can take them again. */
export async function readScanColours(host: PluginHost, paint: TrianglePaint): Promise<void> {
  const source = host.sources.current.scan
  if (!source || extensionOf(source.name) !== '3mf') return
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
    useColorize.setState({ fileColours: { ...file, found: match.found, missed: match.coloured - match.found }, fileAsk: !paint.painted })
  } catch (e) {
    useStore.getState().setError(msg('colorize.import.failed', { why: wordsOf(e) }))
  }
}

/** Paint the model in its file's colours, the palette theirs. One step of
 *  the undo history. */
export function keepFileColours(): void {
  const { fileColours: file, paint } = useColorize.getState()
  if (!file || !paint) return
  const inks = fileInks(file, file.colours.length <= ALL_COLOURS ? file.colours.length : FIRST_COLOURS)
  historyAction(step(msg('colorize.history.import')), () => {
    paint.clear()
    layFileColours(paint, file, inks, inks.of.map((i) => i + 1))
    useColorize.setState({ palette: [...inks.colours], plate: inks, active: 0, erase: false, fileAsk: false })
    useColorize.getState().changed()
    useColorize.getState().commit()
  })
  const { found: n, missed } = file
  useStore
    .getState()
    .setStatus(missed > 0 ? msg('colorize.import.partly', { n, missed, colours: inks.colours.length }) : msg('colorize.import.done', { n, colours: inks.colours.length }))
}

/** Leave the model bare. Its file's colours can still be taken later. */
export const leaveFileColours = (): void => useColorize.setState({ fileAsk: false })
