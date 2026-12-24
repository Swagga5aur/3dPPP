// SPDX-License-Identifier: AGPL-3.0-only
// A picture made into a flat part (core/imagePlate.ts): the picture read and
// shrunk to the detail asked by the browser's own drawing, its colours
// brought down, the plate built at the size asked and opened as the scan —
// and once the workspace has read the plate's paint, its top painted from
// the picture, one step of the undo history (see applyPlate, from
// useColorizePlugin). The last picture is kept, so the plate can be made
// again at another size without picking it again.
//
// The plate's palette is the picture's colours and any added by hand, one
// list (PlateInks): the number of colours, joining, parting and leaving out
// change the palette and the paint together, there and then. A model opened
// from a coloured 3MF has its file's colours in the picture's stead
// (core/fileColours.ts), and its palette is worked the same way.

import type { PluginHost } from '../../../src/plugins/api'
import { buildMeshFile } from '../../../src/core/exportMesh'
import { useStore } from '../../../src/state/store'
import { MessageError, wordsOf } from '../../../src/i18n'
import { fileSource, layFileColours, paintedByHand, suggestColours, type FileColours } from '../core/fileColours'
import { heldPlaces, inkPlaces, isLocked, regather, type ColourSource } from '../core/heldInks'
import { nearestColour, pictureColours, PictureSampler, paintPlate, plateMesh, quantise } from '../core/imagePlate'
import type { Hex } from '../../../src/paint/palette'
import type { TrianglePaint } from '../../../src/paint/trianglePaint'
import { historyAction } from '../../../src/state/historyStore'
import { PLATE_RANGE, useColorize, type ColorizeState, type PlateInks, type PlatePixels } from '../state/colorizeStore'
import { commitPaint, step } from './colorizeHistory'
import { msg } from '../words'

/** The picture's pixels to a cell of the plate's grid, across and down. */
const CELL_PIXELS = 4
/** Cuts of the grid's triangles where a boundary crosses them: down to an
 *  eighth of a cell, half a pixel. */
const CUTS = 4

/** The picture's pixels across its longer side when its colours are found:
 *  the same whatever the plate's detail, and few enough to find them again
 *  as their number is set. */
const COLOUR_DETAIL = 1000

let lastPicture: File | null = null
let pictures = 0

/** A picture's pixels, drawn `long` across its longer side. */
function pixels(bitmap: ImageBitmap, long: number): PlatePixels {
  const k = long / Math.max(bitmap.width, bitmap.height)
  const cols = Math.max(1, Math.round(bitmap.width * k))
  const rows = Math.max(1, Math.round(bitmap.height * k))
  const canvas = document.createElement('canvas')
  canvas.width = cols
  canvas.height = rows
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, cols, rows)
  return { rgba: ctx.getImageData(0, 0, cols, rows).data, cols, rows }
}

type PlatePicture = NonNullable<ColorizeState['platePicture']>

/** The picture's colours brought down to `count`, each painted in its own,
 *  the first of a palette. */
function findInks(picture: PlatePicture, count: number): PlateInks {
  const { rgba, cols, rows } = picture.colour
  const colours = quantise(rgba, cols, rows, count).palette
  return { picture: picture.key, count, colours, of: colours.map((_, i) => i) }
}

/** The picture's colours at each place of the plate: `of`, a place in the
 *  palette for each, −1 for bare. */
const samplerOf = ({ detail }: PlatePicture, inks: PlateInks, of: readonly number[] = inks.of) =>
  new PictureSampler(detail.rgba, detail.cols, detail.rows, inks.colours, of.map((i) => i + 1))

/** The colours of a coloured 3MF brought down to `count`, each painted in
 *  its own, the first of a palette. */
export function fileInks(file: FileColours, count: number): PlateInks {
  const colours = suggestColours(file, count)
  return { picture: file.key, count, colours, of: colours.map((_, i) => i) }
}

/** The most colours a model is painted in from its file. */
export const mostFileColours = (file: FileColours) => Math.min(64, file.colours.length)

/** Each picture's colours, counted once. */
const counted = new WeakMap<PlatePixels, ColourSource>()
function pictureSource({ colour }: PlatePicture): ColourSource {
  let got = counted.get(colour)
  if (!got) counted.set(colour, (got = pictureColours(colour.rgba)))
  return got
}

/** What the paint is painted from — the plate's picture, or the colours of
 *  the scan's file — and how the palette stands to it, while it is that
 *  one's. `lay` paints it in the colours found, `of` a place in the palette
 *  for each, −1 for bare; with `from`, only what wears that label. */
function plateNow() {
  const { platePicture: picture, fileColours: file, plate, paint, palette } = useColorize.getState()
  if (!paint || !plate) return null
  if (picture && plate.picture === picture.key) {
    const lay = (inks: PlateInks, of: readonly number[], from?: number) => void paintPlate(paint, samplerOf(picture, inks, of), CUTS, from)
    return { plate, paint, palette, most: PLATE_RANGE.colours.max as number, source: () => pictureSource(picture), lay, again: (inks: PlateInks) => () => lay(inks, inks.of) }
  }
  if (file && plate.picture === file.key) {
    const labels = (of: readonly number[]) => of.map((i) => i + 1)
    return {
      plate,
      paint,
      palette,
      most: mostFileColours(file),
      source: () => fileSource(file),
      lay: (inks: PlateInks, of: readonly number[], from?: number) => layFileColours(paint, file, inks, labels(of), { from }),
      // What was painted by hand is told apart before the palette changes,
      // and stays: a model is mended by hand, and then tried in fewer colours.
      again: (inks: PlateInks) => {
        const keep = paintedByHand(paint, file, plate, labels(plate.of))
        return () => layFileColours(paint, file, inks, labels(inks.of), { keep })
      },
    }
  }
  return null
}

/** Find another number of colours in the plate's picture and paint its top
 *  in them, or in the model's file and paint the model. Shades joined,
 *  colours locked and colours left out stay as they are, and count; colours
 *  added by hand stay in the palette beside them. The rest keeps its paint,
 *  in the nearest of the colours found. */
export function setPlateColours(count: number): void {
  const now = plateNow()
  if (!now || now.plate.picture === useColorize.getState().platePicture?.key) useColorize.getState().setPlate({ plateColours: count })
  if (!now || !Number.isFinite(count)) return
  const wanted = Math.min(now.most, Math.max(1, Math.round(count)))
  const places = inkPlaces(now.plate).length
  const held = heldPlaces(now.plate).length
  if (wanted < held) useStore.getState().setStatus(msg('colorize.plate.held', { n: held }))
  if (Math.max(wanted, held) === places) return
  const { palette: found, placeOf, ...next } = regather(now.source(), now.plate, now.palette, wanted)
  // Nothing found, or more asked for than there are.
  if (found.length === 0 || found.length === places) return
  const inks: PlateInks = { picture: now.plate.picture, count: found.length, ...next }
  const again = now.again(inks)
  const own = now.palette.map((_, i) => i).filter((i) => !now.plate.of.includes(i))
  const palette = [...found, ...own.map((i) => now.palette[i])]
  historyAction(step(msg('colorize.history.plateColours')), () => {
    const kept = (h: Hex, i: number) => (own.includes(i) ? found.length + own.indexOf(i) : (placeOf.get(i) ?? nearestColour(h, found)))
    now.paint.relabel([0, ...now.palette.map((h, i) => kept(h, i) + 1)])
    again()
    // The colour in hand stays in hand, or the nearest to it does.
    const active = useColorize.getState().active
    useColorize.setState({ active: kept(now.palette[active], active) })
    settle(palette, inks)
  })
}

/** Lock the colour at `index` as it is, whatever number of colours is asked
 *  for, or let it go again. */
export function togglePlateLock(index: number): void {
  const now = plateNow()
  if (!now || !now.plate.of.includes(index)) return
  const { plate, palette } = now
  const members = plate.of.map((_, c) => c).filter((c) => plate.of[c] === index)
  const others = (plate.locked ?? []).filter((c) => !members.includes(c))
  const locked = isLocked(plate, index)
  historyAction(step(msg(locked ? 'colorize.history.unlockColour' : 'colorize.history.lockColour')), () => settle(palette, { ...plate, locked: locked ? others : [...others, ...members] }))
}

/** Paint the colours joined into the one at `index` each in its own again,
 *  wherever the plate still wears it. */
export function partPlateColour(index: number): void {
  const now = plateNow()
  if (!now) return
  const { plate } = now
  const members = plate.of.map((_, c) => c).filter((c) => plate.of[c] === index)
  if (members.length < 2) return
  // The one whose colour it wears keeps it — recoloured, the most common.
  const stays = members.find((c) => plate.colours[c] === now.palette[index]) ?? members[0]
  addInks(members.filter((c) => c !== stays), index + 1, 'colorize.history.partColour')
}

/** Paint a colour of the picture left out again, where the plate is bare. */
export const takePlateColour = (colour: number): void => addInks([colour], 0, 'colorize.history.takeColour')

/** Give colours of the picture places of their own in the palette, and paint
 *  them where the picture shows them and the plate wears `from`. */
function addInks(colours: readonly number[], from: number, name: 'colorize.history.partColour' | 'colorize.history.takeColour'): void {
  const now = plateNow()
  if (!now) return
  const { plate } = now
  const palette = [...now.palette, ...colours.map((c) => plate.colours[c])]
  const place = (c: number) => now.palette.length + colours.indexOf(c)
  historyAction(step(msg(name)), () => {
    const only = plate.of.map((_, c) => (colours.includes(c) ? place(c) : -1))
    now.lay(plate, only, from)
    settle(palette, { ...plate, of: plate.of.map((i, c) => (colours.includes(c) ? place(c) : i)) })
  })
}

function settle(palette: Hex[], plate: PlateInks): void {
  useColorize.setState((s) => ({ palette, plate, active: Math.min(s.active, palette.length - 1) }))
  useColorize.getState().changed()
  useColorize.getState().commit()
}

/** Read a picture and open the plate made of it as the scan. */
export async function plateFromImage(host: PluginHost, file: File): Promise<void> {
  const { plateWidth, plateDepth, plateThickness, plateKeepShape, plateDetail, plateColours, platePicture: was, plate: wasInks, palette: wasPalette } = useColorize.getState()
  try {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new MessageError(msg('colorize.plate.unreadable', { file: file.name }))
    })
    const detail = pixels(bitmap, plateDetail)
    const { cols, rows } = detail
    const again = file === lastPicture && was
    const picture: PlatePicture = again
      ? { ...was, detail }
      : { key: `${++pictures}`, colour: pixels(bitmap, Math.min(COLOUR_DETAIL, Math.max(bitmap.width, bitmap.height))), detail }
    bitmap.close()
    // The same picture again keeps the palette as it was made of it.
    const kept = again && wasInks?.picture === picture.key ? wasInks : null
    const plate = kept ?? findInks(picture, plateColours)
    if (plate.colours.length === 0) throw new MessageError(msg('colorize.plate.empty', { file: file.name }))
    const palette = kept ? wasPalette : [...plate.colours]
    const depth = plateKeepShape ? (plateWidth * rows) / cols : plateDepth
    const mesh = plateMesh(Math.max(1, Math.ceil(cols / CELL_PIXELS)), Math.max(1, Math.ceil(rows / CELL_PIXELS)), plateWidth, depth, plateThickness)
    const stem = file.name.replace(/\.[^.]*$/, '') || 'picture'
    // i18n-ok: the file's own name and header
    const built = buildMeshFile('stl', [{ name: stem, positions: mesh.positions, indices: mesh.indices }], null, `3dPPP plate - ${stem}`)!
    lastPicture = file
    const plateName = `${stem}-plate.stl` // units-ok: no unit, a file name
    useColorize.setState({
      plateFrom: file.name,
      platePicture: picture,
      plateScan: plateName,
      pendingPlate: { sampler: samplerOf(picture, plate), palette, plate, depth: CUTS, triangles: mesh.indices.length / 3 },
    })
    // i18n-ok: the file's own name
    await host.openScan(new File([built.bytes as BlobPart], plateName), 'mm') // units-ok: the plate is built in millimetres, an id
  } catch (e) {
    useColorize.setState({ pendingPlate: null })
    useStore.getState().setError(msg('colorize.plate.failed', { why: wordsOf(e) }))
  }
}

/** Make the last picture's plate again, at the sizes set now and in the
 *  palette it has. */
export function plateAgain(host: PluginHost): Promise<void> {
  return lastPicture ? plateFromImage(host, lastPicture) : Promise.resolve()
}

/** Paint the plate's top from its picture, once the workspace has read the
 *  plate: true when it was this plate. A picture whose plate was not opened
 *  — the opening refused or put off — is let go on the next paint read. */
export function applyPlate(paint: TrianglePaint): boolean {
  const pending = useColorize.getState().pendingPlate
  if (!pending) return false
  useColorize.setState({ pendingPlate: null })
  if (paint.triangles !== pending.triangles) return false
  paintPlate(paint, pending.sampler, pending.depth)
  useColorize.setState({ palette: [...pending.palette], plate: pending.plate ?? null, active: 0, tool: 'brush' })
  useColorize.getState().changed()
  commitPaint(msg('colorize.history.plate'))
  useStore.getState().setStatus(msg('colorize.plate.done', { n: pending.palette.length }))
  return true
}
