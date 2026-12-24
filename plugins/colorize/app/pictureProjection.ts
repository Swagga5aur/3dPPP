// SPDX-License-Identifier: AGPL-3.0-only
// A picture laid onto the model that shows it (core/pictureMapping.ts): the
// picture read, the direction taken from the view, the pairs of points that
// place it picked on the picture and on the model, and the picture thrown
// onto the paint, one step of the undo history.
//
// Laying it again — after another pair, a turn of the view — replaces what
// the last laying painted rather than painting over it, so long as nothing
// else was painted since: the paint from before it is put back first.

import type { PluginHost } from '../../../src/plugins/api'
import { useStore } from '../../../src/state/store'
import { language, MessageError, say, wordsOf, type Message } from '../../../src/i18n'
import type { Vec3 } from '../../../src/core/types'
import { joined, leftOut, parted } from '../core/colourGroups'
import { PictureSampler, quantise } from '../core/imagePlate'
import { DepthBuffer, fitPicture, projectPicture, triangleLabels, ViewPlane, type ViewFrame } from '../core/pictureMapping'
import { VIEW_PAIRS_MIN, viewFromPairs, type PairView } from '../core/pictureView'
import type { V3 } from '../../../src/paint/trianglePaint'
import { meanColourAt, nearestTriangle, paintParts, paintSeedParts, paletteLabelAt, seedPart, seedsOf, voteParts } from '../core/partColours'
import { SeamField } from '../../../src/paint/seams'
import { LabelNeighbourhood, outvoted } from '../core/neighbourhood'
import { hexToRgb, MAX_COLOURS, type Hex } from '../../../src/paint/palette'
import { edgeNeighbours, markedTriangles, type PaintSnapshot, type TrianglePaint } from '../../../src/paint/trianglePaint'
import { spreadColours } from '../../../src/paint/spread'
import { cutBackdrop, pairAreas, patchShareAt, pictureRegion, picturePatches, pixelLabels } from '../core/pictureRegions'
import { partRadiusOf, useColorize, wallsDone, type ProjectionPair, type ProjectionPicture, type ProjectionSheet } from '../state/colorizeStore'
import { paintSceneOf } from '../../../src/paint/paintScene'
import { historyAction } from '../../../src/state/historyStore'
import { commitPaint, step } from './colorizeHistory'
import { msg } from '../words'

/** The picture's pixels read across its longer side. */
const DETAIL = 1000

/** What the last laying left, to know it by, and the paint and palette from
 *  before it, to lay the next in their place — the next onto the same
 *  stretch of the model, `area` (laid onto another, an arm after the body,
 *  it adds to the last rather than replacing it). */
let last: { result: PaintSnapshot | null; base: PaintSnapshot | null; palette: Hex[]; area: string } | null = null

/** The triangles marked with the app's marking tools, as a mask; null with
 *  none marked. */
function markedMask(host: PluginHost, paint: TrianglePaint): { mask: Uint8Array; key: string } | null {
  const marked = host.sceneRef.current?.paintedVertices()
  if (!marked || marked.length === 0) return null
  const tris = markedTriangles(paint.indices, marked, paint.vertexPositions().length / 3)
  if (tris.length === 0) return null
  const mask = new Uint8Array(paint.triangles)
  // The area known by its triangles, summed and hashed.
  let h = 2166136261
  for (const t of tris) {
    mask[t] = 1
    h = Math.imul(h ^ t, 16777619)
  }
  return { mask, key: `${tris.length}:${h >>> 0}` }
}

/** Every picture of the model, the one shown as it is now. */
export function sheetsNow(): ProjectionSheet[] {
  const s = useColorize.getState()
  const sheets = s.projSheets.slice()
  if (s.projPicture && s.projSheet >= 0 && s.projSheet < sheets.length)
    sheets[s.projSheet] = { picture: s.projPicture, pairs: s.projPairs, groups: s.projGroups, view: s.projView }
  return sheets
}

/** The fields the picture shown lives in, for `sheet`. */
function shown(sheet: ProjectionSheet | null) {
  return {
    projPicture: sheet?.picture ?? null,
    projPairs: sheet?.pairs ?? [],
    projGroups: sheet?.groups ?? null,
    projView: sheet?.view ?? null,
    projStep: null,
    projRegion: null,
    projPickRegion: false,
  }
}

/** Show another of the model's pictures, with its own pairs; a pair half
 *  picked on the one left goes. */
export function showSheet(index: number): void {
  const s = useColorize.getState()
  if (index === s.projSheet || index < 0 || index >= s.projSheets.length) return
  cancelPair()
  const sheets = sheetsNow()
  useColorize.setState({ projSheets: sheets, projSheet: index, ...shown(sheets[index]) })
}

/** The pairs of the picture shown made colour spots, before it goes: each
 *  where it is on the model, in the colour it paints now — chosen by hand
 *  or read off the picture — and keeping to its part if it does now. A pair
 *  half picked goes. */
function pairsToSpots(): void {
  cancelPair()
  const s = useColorize.getState()
  const { projPicture: picture, projPairs: pairs, projSheet: shownAt } = s
  if (!picture || pairs.length === 0) return
  const colours = pairColours()
  const sheet = { picture, pairs, groups: s.projGroups }
  const spots = pairs.map((p, i) => {
    const { colour } = colours[i]
    const { keep, auto } = pairKeeps(sheet, p)
    // A pair on the backdrop paints nothing, and only seems to keep to a
    // small area: given a colour later, its spot spreads as any does.
    return { model: p.model!, colour, ...(keep && (colour || !auto) ? { keep: true } : {}) }
  })
  // What the pairs painted is the spots' from now on, by their numbers.
  if (painters) {
    const before = s.projSpots.length
    painters = { ...painters, who: painters.who.map((w) => (!w.spot && w.sheet === shownAt ? { ...w, n: before + w.n, sheet: -1, file: null, spot: true } : w)) }
  }
  useColorize.setState({ projPairs: [], projSpots: [...s.projSpots, ...spots], projHover: null })
  useStore.getState().setStatus(msg('colorize.project.pairsKept', { n: spots.length }))
}

/** Read a picture to lay onto the model, beside those there already — the
 *  model's back, say, beside its front — and show it. */
export async function openProjectionPicture(file: File): Promise<void> {
  try {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new MessageError(msg('colorize.plate.unreadable', { file: file.name }))
    })
    const long = Math.max(bitmap.width, bitmap.height)
    const k = Math.min(1, DETAIL / long)
    const cols = Math.max(1, Math.round(bitmap.width * k))
    const rows = Math.max(1, Math.round(bitmap.height * k))
    const canvas = document.createElement('canvas')
    canvas.width = cols
    canvas.height = rows
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, cols, rows)
    bitmap.close()
    const rgba = ctx.getImageData(0, 0, cols, rows).data
    const sheet: ProjectionSheet = { picture: { name: file.name, url: URL.createObjectURL(file), rgba, cols, rows }, pairs: [], groups: null, view: null }
    cancelPair()
    const sheets = [...sheetsNow(), sheet]
    useColorize.setState({ projSheets: sheets, projSheet: sheets.length - 1, ...shown(sheet) })
  } catch (e) {
    useStore.getState().setError(msg('colorize.project.failed', { why: wordsOf(e) }))
  }
}

/** Put the picture shown away, its pairs staying as colour spots; the next
 *  is shown, if there is one. */
export function closeProjectionPicture(): void {
  pairsToSpots()
  const s = useColorize.getState()
  if (s.projPicture) URL.revokeObjectURL(s.projPicture.url)
  last = null
  const sheets = sheetsNow().filter((_, i) => i !== s.projSheet)
  // The pictures after it move up one.
  if (painters) painters = { ...painters, who: painters.who.map((w) => (w.sheet > s.projSheet ? { ...w, sheet: w.sheet - 1 } : w)) }
  // With spots left, painting at them again still replaces the last run.
  if (sheets.length === 0 && s.projSpots.length === 0) lastPairs = null
  const next = Math.min(s.projSheet, sheets.length - 1)
  useColorize.setState({ projSheets: sheets, projSheet: next, ...shown(sheets[next] ?? null) })
}

/** Take the direction to throw the picture along from the view as it is —
 *  in place of one worked out from the pairs, too. */
export function takeView(host: PluginHost): void {
  const scene = paintSceneOf(host.sceneRef.current)
  if (scene) useColorize.setState({ projView: scene.viewFrame(), projViewFromPairs: false })
}

/** The way the surface faces at each spot of the model asked about, kept
 *  for the paint it was read off: finding its triangle reads them all. */
let facings: { paint: TrianglePaint; at: Map<string, V3 | null> } | null = null

function facingAt(paint: TrianglePaint, p: Vec3): V3 | null {
  if (facings?.paint !== paint) facings = { paint, at: new Map() }
  const key = p.join(',')
  if (facings.at.has(key)) return facings.at.get(key)!
  const t = nearestTriangle(paint, p)
  let n: V3 | null = null
  if (t >= 0) {
    const pos = paint.vertexPositions()
    const a = paint.indices[t * 3] * 3, b = paint.indices[t * 3 + 1] * 3, c = paint.indices[t * 3 + 2] * 3
    const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]]
    const v = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]]
    n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  }
  facings.at.set(key, n)
  return n
}

/** The direction a picture was taken from, worked out from its pairs, with
 *  the pairs left out as not fitting numbered as in its list; null with too
 *  few pairs, or all on one flat side of the model. Kept while the pairs
 *  stay the same. */
const pairViews = new Map<string, PairView | null>()

export function pairView(sheet: Pick<ProjectionSheet, 'picture' | 'pairs'>, paint: TrianglePaint | null): PairView | null {
  const { picture } = sheet
  const at = sheet.pairs.map((p, i) => (p.picture && p.model ? i : -1)).filter((i) => i >= 0)
  if (at.length < VIEW_PAIRS_MIN) return null
  const key = `${picture.url}|${picture.cols}x${picture.rows}|${paint ? 1 : 0}|${JSON.stringify(at.map((i) => [sheet.pairs[i].picture, sheet.pairs[i].model]))}`
  if (pairViews.has(key)) return pairViews.get(key)!
  const got = viewFromPairs(
    at.map((i) => {
      const p = sheet.pairs[i]
      return {
        picture: [p.picture![0] * picture.cols, p.picture![1] * picture.rows] as [number, number],
        model: p.model!,
        facing: paint ? facingAt(paint, p.model!) : null,
      }
    }),
    Math.hypot(picture.cols, picture.rows),
  )
  const view = got && { ...got, used: got.used.map((k) => at[k]), left: got.left.map((k) => at[k]) }
  if (pairViews.size >= 16) pairViews.delete(pairViews.keys().next().value!)
  pairViews.set(key, view)
  return view
}

/** Where a picture's direction comes from: its pairs, the view taken, or the
 *  view as it is now. */
export type ViewSource = 'pairs' | 'taken' | 'screen'

/** The direction to throw a picture along: worked out from its pairs if
 *  asked and they are enough, else the view taken for it, else — for the
 *  picture shown, `now` the view as it is — none. */
export function sheetView(
  sheet: Pick<ProjectionSheet, 'picture' | 'pairs' | 'view'>,
  paint: TrianglePaint | null,
  now: (() => ViewFrame) | null,
): { view: ViewFrame; from: ViewSource } | null {
  const fromPairs = useColorize.getState().projViewFromPairs ? pairView(sheet, paint) : null
  if (fromPairs) return { view: fromPairs.view, from: 'pairs' }
  if (sheet.view) return { view: sheet.view, from: 'taken' }
  return now ? { view: now(), from: 'screen' } : null
}

/** Start picking pairs: each pair's two spots in either order, and as one
 *  is done the next begins, till picking is stopped (cancelPair). */
export function startPair(): void {
  const s = useColorize.getState()
  const pairs = s.projPairs.filter((p) => p.picture && p.model)
  useColorize.setState({
    projPairs: [...pairs, { picture: null, model: null }],
    projStep: 'either',
    projPickRegion: false,
    projRegion: null,
    // A wall being drawn is done with.
    projWalls: wallsDone(s),
    projWallDrawing: false,
    projWallFrom: null,
    projSpotting: false,
  })
}

/** The spot on the picture of the pair being picked, as shares of its width
 *  and height. */
export function pickPicture(u: number, v: number): void {
  const s = useColorize.getState()
  if ((s.projStep !== 'picture' && s.projStep !== 'either') || s.projPairs.length === 0) return
  const pairs = s.projPairs.slice()
  const pair = { ...pairs[pairs.length - 1], picture: [u, v] as [number, number] }
  pairs[pairs.length - 1] = pair
  if (pair.model) pairs.push({ picture: null, model: null })
  useColorize.setState({ projPairs: pairs, projStep: pair.model ? 'either' : 'model' })
}

/** The pair's spot on the model. */
export function pickModel(at: Vec3): void {
  const s = useColorize.getState()
  if ((s.projStep !== 'model' && s.projStep !== 'either') || s.projPairs.length === 0) return
  const pairs = s.projPairs.slice()
  const pair = { ...pairs[pairs.length - 1], model: at }
  pairs[pairs.length - 1] = pair
  if (pair.picture) pairs.push({ picture: null, model: null })
  useColorize.setState({ projPairs: pairs, projStep: pair.picture ? 'either' : 'picture' })
}

/** Stop picking; a pair left half picked, or not begun, goes. */
export function cancelPair(): void {
  const s = useColorize.getState()
  useColorize.setState({ projPairs: s.projPairs.filter((p) => p.picture && p.model), projStep: null })
}

/** Remove a pair; picking, if under way, goes on with the pair it was on. */
export function removePair(index: number): void {
  const s = useColorize.getState()
  useColorize.setState({ projPairs: s.projPairs.filter((_, i) => i !== index) })
}

export function clearPairs(): void {
  useColorize.setState({ projPairs: [], projStep: null })
}

/** Set the colour a pair of the picture shown paints its part, or, with
 *  null, read it off the picture again. */
export function setPairColour(index: number, colour: Hex | null): void {
  const s = useColorize.getState()
  if (index < 0 || index >= s.projPairs.length) return
  const pairs = s.projPairs.slice()
  const { colour: _was, ...rest } = pairs[index]
  pairs[index] = colour ? { ...rest, colour } : rest
  useColorize.setState({ projPairs: pairs })
}

/** Have a pair paint its part and no further, or spread as the rest do —
 *  set by hand — or, with null, have that chosen for it again. */
export function setPairKeep(index: number, keep: boolean | null): void {
  const s = useColorize.getState()
  if (index < 0 || index >= s.projPairs.length) return
  const pairs = s.projPairs.slice()
  const { keep: _was, ...rest } = pairs[index]
  pairs[index] = keep === null ? rest : { ...rest, keep }
  useColorize.setState({ projPairs: pairs })
}

/** The picture's areas are read on a grid this many cells across its
 *  longer side: as fine as telling a tie from the fur needs, and quick
 *  enough to read again as each pair is added. */
const AREA_CELLS = 400

/** A picture's areas as its pairs paint them (core/pictureRegions.ts
 *  pairAreas), each area's patches, kept while the pairs and how they are
 *  read stay the same. */
const areasRead = new Map<string, { labels: Uint8Array; cols: number; rows: number; patches: ReturnType<typeof picturePatches> }>()

function areasOf(sheet: Pick<ProjectionSheet, 'picture' | 'groups' | 'pairs'>) {
  const { picture } = sheet
  const pairs = completePairs(sheet.pairs)
  if (pairs.length === 0) return null
  const read = pairs.every((p) => p.colour) ? null : pairReader(sheet as ProjectionSheet)
  const pixels = pixelsOf(picture)
  // Each paint colour a label of its own, from 1; a pair painting nothing —
  // on a colour left out — 0, as are the colours left out themselves.
  const ids = new Map<string, number>()
  const idOf = (hex: Hex | null) => {
    if (!hex) return 0
    const h = hex.toLowerCase()
    if (!ids.has(h)) ids.set(h, Math.min(255, ids.size + 1))
    return ids.get(h)!
  }
  const samples = pairs.map((p) => ({
    rgb: (hexToRgb(meanColourAt(pixels, picture.cols, picture.rows, p.picture[0], p.picture[1])) ?? [0, 0, 0]) as [number, number, number],
    label: idOf(p.colour ?? read?.(p.picture) ?? null),
  }))
  const groups = colourGroups(sheet as ProjectionSheet)
  if (groups) for (let i = 0; i < groups.colours.length; i++) if (groups.of[i] < 0) samples.push({ rgb: (hexToRgb(groups.colours[i]) ?? [0, 0, 0]) as [number, number, number], label: 0 })
  const key = `${picture.url}|${JSON.stringify(samples)}`
  let got = areasRead.get(key)
  if (!got) {
    const step = Math.max(1, Math.ceil(Math.max(picture.cols, picture.rows) / AREA_CELLS))
    const areas = pairAreas(pixels, picture.cols, picture.rows, samples, step)
    if (areasRead.size >= 6) areasRead.delete(areasRead.keys().next().value!)
    got = { ...areas, patches: picturePatches(areas.labels, areas.cols, areas.rows) }
    areasRead.set(key, got)
  }
  return got
}

/** Whether a pair keeps to its part, and whether that was chosen for it:
 *  set by hand, as set; else when the area of the picture going with the
 *  pairs of its colour, round its spot, is small. Measured on the picture,
 *  not the model — a fur pair paints one small clump of the fur, yet the
 *  fur is to spread — and by the pairs, not the colour alone, so the fur's
 *  lit and shaded stretches, each with pairs of the fur's colour, count as
 *  one large area. */
export function pairKeeps(sheet: Pick<ProjectionSheet, 'picture' | 'groups' | 'pairs'>, pair: ProjectionPair): { keep: boolean; auto: boolean } {
  if (pair.keep !== undefined) return { keep: pair.keep, auto: false }
  const share = useColorize.getState().projKeepShare
  if (!(share > 0) || !pair.picture) return { keep: false, auto: true }
  const areas = areasOf(sheet)
  if (!areas) return { keep: false, auto: true }
  return { keep: patchShareAt(areas.patches, areas.labels, areas.cols, areas.rows, pair.picture[0], pair.picture[1]) < share, auto: true }
}

type CompletePair = ProjectionPair & { picture: [number, number]; model: Vec3 }

/** The pairs both of whose spots are picked. */
export function completePairs(pairs: readonly ProjectionPair[]): CompletePair[] {
  return pairs.filter((p): p is CompletePair => p.picture !== null && p.model !== null)
}

/** The picture's colours in the palette: each the same as one there, or
 *  added, or — with the palette full — the nearest there. Returns the
 *  palette and each colour's label, from 1 (index 0 unused). */
export function mergeColours(palette: readonly Hex[], colours: readonly Hex[]): { palette: Hex[]; labels: number[] } {
  const out = palette.slice()
  const labels = [0]
  for (const hex of colours) {
    let at = out.findIndex((h) => h.toLowerCase() === hex.toLowerCase())
    if (at < 0 && out.length < MAX_COLOURS) at = out.push(hex) - 1
    if (at < 0) {
      const [r, g, b] = hexToRgb(hex) ?? [0, 0, 0]
      let best = Infinity
      out.forEach((h, i) => {
        const [r2, g2, b2] = hexToRgb(h) ?? [0, 0, 0]
        const d = 2 * (r - r2) ** 2 + 4 * (g - g2) ** 2 + 3 * (b - b2) ** 2
        if (d < best) [best, at] = [d, i]
      })
    }
    labels.push(at + 1)
  }
  return { palette: out, labels }
}

/** A picture's pixels as they are read: its plain backdrop made see-through
 *  where it reaches in from the edges (core/pictureRegions.ts cutBackdrop),
 *  so that only the backdrop is left out, not its colour wherever it is —
 *  white teeth before a white backdrop stay white. Kept per picture. */
const cutOut = new Map<string, Uint8Array | Uint8ClampedArray>()

export function pixelsOf(picture: ProjectionPicture): Uint8Array | Uint8ClampedArray {
  let got = cutOut.get(picture.url)
  if (!got) {
    got = cutBackdrop(picture.rgba, picture.cols, picture.rows)?.rgba ?? picture.rgba
    if (cutOut.size >= 8) cutOut.delete(cutOut.keys().next().value!)
    cutOut.set(picture.url, got)
  }
  return got
}

/** The picture's colours as it is read now — brought down to the colours
 *  asked, or the palette's own — kept while those stay as they are. Its
 *  backdrop is see-through as read, so none of them is left out to begin
 *  with: `background` stays −1, for the lists that ask. */
const read = new Map<string, { key: string; colours: Hex[]; background: number }>()

export function pictureColours(picture: ProjectionPicture | null = useColorize.getState().projPicture): { key: string; colours: Hex[]; background: number } | null {
  const s = useColorize.getState()
  if (!picture) return null
  // `cut`: read with the backdrop cut out; groups set on the colours as
  // they were read before are not matched to these.
  const key = `${picture.url}|cut|${s.projUsePalette ? 'palette:' + s.palette.join(',') : s.projColours}`
  let got = read.get(key)
  if (!got) {
    const colours = s.projUsePalette ? s.palette.slice() : quantise(pixelsOf(picture), picture.cols, picture.rows, s.projColours).palette
    // A few kept, one or two for each of the model's pictures.
    if (read.size >= 8) read.delete(read.keys().next().value!)
    got = { key, colours, background: -1 }
    read.set(key, got)
  }
  return got
}

/** Colours told apart as the eye tells them, as mergeColours weighs them. */
function colourDistance(a: readonly number[], b: readonly number[]): number {
  return 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2
}

/** Put the picture's colours — one for each group, those left out not — in
 *  the palette: `add`ed to it, a colour there already not twice, or in
 *  place of it, what is painted taking the nearest of them. From then on
 *  the picture is read in the palette's colours, so they are the one list
 *  to change. One step of undo. */
export function paletteFromPicture(how: 'add' | 'replace'): void {
  const s = useColorize.getState()
  const groups = s.projUsePalette ? null : colourGroups()
  if (!groups) return
  const hexes = [...new Set(groups.of.filter((g) => g >= 0))].sort((a, b) => a - b).map((g) => groups.colours[g].toLowerCase() as Hex)
  if (hexes.length === 0) return
  let palette: Hex[]
  let status: ReturnType<typeof msg>
  if (how === 'add') {
    const have = new Set(s.palette.map((h) => h.toLowerCase()))
    const fresh = hexes.filter((h) => !have.has(h))
    const room = Math.max(0, MAX_COLOURS - s.palette.length)
    palette = [...s.palette, ...fresh.slice(0, room)]
    const added = Math.min(room, fresh.length)
    status =
      fresh.length > room
        ? msg('colorize.toPalette.full', { n: added, left: fresh.length - added })
        : msg('colorize.toPalette.added', { n: added })
  } else {
    palette = hexes.slice(0, MAX_COLOURS)
    status = msg('colorize.toPalette.replaced', { n: palette.length })
  }
  historyAction(step(msg(how === 'add' ? 'colorize.history.toPalette.add' : 'colorize.history.toPalette.replace')), () => {
    let plate = s.plate
    if (how === 'replace') {
      // What is painted keeps its colour if the new palette has it, else
      // takes the nearest there.
      const rgb = palette.map((h) => hexToRgb(h) ?? [0, 0, 0])
      const map = [0, ...s.palette.map((h) => {
        const same = palette.findIndex((p) => p.toLowerCase() === h.toLowerCase())
        if (same >= 0) return same + 1
        const c = hexToRgb(h) ?? [0, 0, 0]
        let best = 0
        rgb.forEach((p, i) => {
          if (colourDistance(p, c) < colourDistance(rgb[best], c)) best = i
        })
        return best + 1
      })]
      s.paint?.relabel(map)
      if (plate) plate = { ...plate, of: plate.of.map((i) => (i < 0 ? i : map[i + 1] - 1)) }
    }
    useColorize.setState({ palette, plate, active: Math.min(s.active, palette.length - 1), erase: false, projUsePalette: true })
    useColorize.getState().changed()
    useColorize.getState().commit()
  })
  useStore.getState().setStatus(status)
}

/** The picture's colours and how they are taken: the groups set for these
 *  colours, or each its own with the background left out — of the picture
 *  shown, or of `sheet`. */
export function colourGroups(sheet?: ProjectionSheet): { key: string; colours: Hex[]; of: number[] } | null {
  const c = pictureColours(sheet ? sheet.picture : undefined)
  if (!c) return null
  const kept = sheet ? sheet.groups : useColorize.getState().projGroups
  if (kept?.key === c.key && kept.of.length === c.colours.length) return { key: c.key, colours: c.colours, of: kept.of }
  return { key: c.key, colours: c.colours, of: c.colours.map((_, i) => (i === c.background ? -1 : i)) }
}

/** Keep the groups as `change` gives them. */
function groupsWith(change: (of: readonly number[], picked: readonly number[]) => number[], picked: readonly number[]): void {
  const g = colourGroups()
  if (g && picked.length > 0) useColorize.setState({ projGroups: { key: g.key, of: change(g.of, picked) } })
}

/** Join the colours picked — and the groups they are in — into one, painted
 *  in the most common of them. */
export const joinColours = (picked: readonly number[]): void => groupsWith(joined, picked)

/** Each colour picked taken on its own again. */
export const splitColours = (picked: readonly number[]): void => groupsWith(parted, picked)

/** Leave the colours picked out — the picture's background, say — or, if
 *  all are left out already, take them again. */
export const leaveOutColours = (picked: readonly number[]): void => groupsWith(leftOut, picked)

/** The model's seams, kept while the paint is the same: finding them is
 *  the slow part. */
let seams: { paint: TrianglePaint; field: SeamField } | null = null

function seamsOf(paint: TrianglePaint): SeamField {
  if (seams?.paint !== paint) seams = { paint, field: new SeamField(paint.vertexPositions(), paint.indices) }
  return seams.field
}

/** What the last painting at the pairs left, and the paint and palette from
 *  before it — as `last` is for a laying. */
let lastPairs: { result: PaintSnapshot | null; base: PaintSnapshot | null; palette: Hex[] } | null = null

/** How the pairs of a picture — the one shown, or `sheet` — read their
 *  colours off it: the colour at a spot, as the head of its group in the
 *  picture's list, or null for a colour left out — the background. Null
 *  for no picture, or one with no colours listed. */
function pairReader(sheet?: ProjectionSheet): ((at: readonly [number, number]) => Hex | null) | null {
  const s = useColorize.getState()
  const picture = sheet ? sheet.picture : s.projPicture
  const groups = colourGroups(sheet)
  if (!picture || !groups || groups.colours.length === 0) return null
  const colours = groups.colours.map((h) => hexToRgb(h) ?? ([0, 0, 0] as [number, number, number]))
  const headOf = (l: number) => (l > 0 && groups.of[l - 1] >= 0 ? groups.of[l - 1] + 1 : 0)
  return ([u, v]) => {
    const head = headOf(paletteLabelAt(pixelsOf(picture), picture.cols, picture.rows, u, v, colours)) - 1
    return head >= 0 ? groups.colours[head] : null
  }
}

/** The colours the complete pairs of the picture shown paint their parts:
 *  each its own if set by hand, else read off the picture (null: left out),
 *  in the order of the pairs. */
export function pairColours(): { colour: Hex | null; chosen: boolean }[] {
  const s = useColorize.getState()
  const read = pairReader()
  return s.projPairs.map((p) =>
    p.colour ? { colour: p.colour, chosen: true } : { colour: p.picture && read ? read(p.picture) : null, chosen: false },
  )
}

/** How wide, in seam radii, the cells are that a picture's colours are
 *  counted over round each triangle — each with the 26 about it, so three
 *  times as wide: wider than a highlight on fur, narrower than a tie. */
const WITNESS_CELL = 1

/** A picture laid onto the model through its pairs, as a witness to where
 *  their colours go: at each triangle's middle, the label of the pair whose
 *  spot in the picture looks likest the picture there (0 where it shows
 *  none, or shows a colour left out — the background). The pairs' own
 *  colours in the picture, not the listed ones: matched to the palette,
 *  fur in the light reads as the skin's colour, but it looks more like
 *  the pair set on lit fur than like the skin's pairs. */
function pictureWitness(
  paint: TrianglePaint,
  sheet: ProjectionSheet,
  view: NonNullable<ProjectionSheet['view']>,
  through: boolean,
  samples: readonly { at: readonly [number, number]; label: number }[],
): Int32Array | null {
  if (samples.length === 0) return null
  const picture = sheet.picture
  const plane = new ViewPlane(view)
  const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, plane)
  const pairs = completePairs(sheet.pairs).map((p) => ({
    picture: [p.picture[0] * picture.cols, p.picture[1] * picture.rows] as [number, number],
    model: plane.at(p.model),
  }))
  const toPicture = fitPicture(pairs, depth.box, picture.cols, picture.rows)
  const groups = colourGroups(sheet)
  const leftOut = groups ? groups.colours.filter((_, i) => groups.of[i] < 0) : []
  const looks = samples.map((p) => meanColourAt(pixelsOf(picture), picture.cols, picture.rows, p.at[0], p.at[1]))
  const sampler = new PictureSampler(pixelsOf(picture), picture.cols, picture.rows, [...looks, ...leftOut])
  const labels = [0, ...samples.map((p) => p.label), ...leftOut.map(() => 0)]
  return triangleLabels(paint, { view: plane, toPicture, sampler, labels, depth: through ? null : depth })
}

/** Paint the part under each pair's spot on the model in the picture's
 *  colour at its spot there — as the picture's colours are listed, a
 *  shade joined to another taken as that one, put in the palette as a
 *  laying would (core/partColours.ts). The pairs of every picture of the
 *  model are taken together, the front's and the back's, each read in its
 *  own picture's colours, so their colours spread and meet in one go. One
 *  step of undo. */
export function paintPairParts(host: PluginHost): void {
  const scene = paintSceneOf(host.sceneRef.current)
  const s = useColorize.getState()
  const paint = s.paint
  if (!scene || !paint) return
  try {
    const sheets = sheetsNow()
    let pairCount = 0
    // Each pair's colour in its picture's list, as the head of its group; a
    // colour left out — the background — paints nothing.
    const found: { tri: number; hex: Hex; sheet: number; at: readonly [number, number]; keep: boolean; n: number }[] = []
    sheets.forEach((sheet, i) => {
      const pairs = completePairs(sheet.pairs)
      if (pairs.length === 0) return
      pairCount += pairs.length
      // A colour set by hand needs nothing read; only the rest do.
      const allSet = pairs.every((p) => p.colour)
      const read = allSet ? null : pairReader(sheet)
      if (!allSet && !read) throw new MessageError(msg('colorize.plate.empty', { file: sheet.picture.name }))
      for (const p of pairs) {
        const hex = p.colour ?? read!(p.picture)
        const tri = nearestTriangle(paint, p.model)
        if (hex && tri >= 0) found.push({ tri, hex, sheet: i, at: p.picture, keep: pairKeeps(sheet, p).keep, n: sheet.pairs.indexOf(p) + 1 })
      }
    })
    // The colour spots, set on the model alone: as pairs, but of no
    // picture, so they teach none what its colours look like.
    s.projSpots.forEach((spot, k) => {
      pairCount++
      const tri = spot.colour ? nearestTriangle(paint, spot.model) : -1
      if (spot.colour && tri >= 0) found.push({ tri, hex: spot.colour, sheet: -1, at: [0, 0], keep: spot.keep === true, n: k + 1 })
    })
    if (pairCount === 0) throw new MessageError(msg('colorize.pairParts.none'))
    const hexes = [...new Set(found.map((f) => f.hex))]
    // Run again with nothing painted since: what the last run painted goes
    // first, so pairs moved or removed leave nothing behind.
    let palette = s.palette
    let restored = false
    if (lastPairs && s.saved === lastPairs.result) {
      if (lastPairs.base) paint.restore(lastPairs.base)
      else paint.clear()
      palette = lastPairs.palette
      restored = true
    } else lastPairs = { result: null, base: s.saved, palette: s.palette.slice() }
    const base = lastPairs
    // Into the palette: a colour there already reused — the palette's own,
    // with Match the palette's colours — the rest added.
    const merged = mergeColours(palette, hexes)
    palette = merged.palette
    const labelOf = new Map(hexes.map((h, i) => [h, merged.labels[i + 1]]))
    const seeds = found.map((f) => ({ tri: f.tri, label: labelOf.get(f.hex)!, keep: f.keep }))
    const radius = partRadiusOf(s, useStore.getState().modelSize)
    const field = seamsOf(paint)
    const wallTris = wallTriangles(paint)
    const walls = wallTris.length > 0 ? new Uint8Array(paint.triangles) : null
    if (walls) for (const t of wallTris) walls[t] = 1
    const { changed, split, given, kept } = paintSeedParts(paint, field, seeds, radius, s.partPockets ? s.partPocketShare : null, walls)
    let ran = given
    if (s.projPairSpread && seeds.length > 0) {
      // The rest of the bare surface, from the parts at the pairs, along the
      // grooves.
      const open = new Uint8Array(paint.triangles)
      for (let t = 0; t < paint.triangles; t++) open[t] = paint.node(t) === 0 ? 1 : 0
      const grown = given.slice()
      const witnesses = sheets.flatMap((sheet, i) => {
        const view = sheetView(sheet, paint, i === s.projSheet ? () => scene.viewFrame() : null)?.view ?? null
        // Each pair's spot and the colour it paints — set by hand or read: a
        // fist reading yellow, set to skin, says the picture's look there
        // is skin.
        const samples = found.filter((f) => f.sheet === i).map((f) => ({ at: f.at, label: labelOf.get(f.hex)! }))
        const shown = view ? pictureWitness(paint, sheet, view, s.projThrough, samples) : null
        if (!shown) return []
        // Read round each triangle, not at it alone: the picture's light
        // makes patches of fur look like skin, outvoted by the fur round
        // them.
        return [new LabelNeighbourhood(paint.vertexPositions(), paint.indices, shown, radius * WITNESS_CELL)]
      })
      // How much of the surface round a triangle its pictures show looking
      // like another colour's pairs.
      const against =
        witnesses.length === 0
          ? null
          : (t: number, label: number) => {
              let no = 0
              for (const near of witnesses) {
                const share = near.share(t)
                if (share) no += outvoted(1 - (share[label] ?? 0))
              }
              return no
            }
      // No colour spreads across a wall; its own triangles take the colours
      // either side of it afterwards.
      const wallBare = walls ? new Uint8Array(paint.triangles) : null
      if (walls && wallBare)
        for (let t = 0; t < paint.triangles; t++)
          if (walls[t] && open[t]) {
            wallBare[t] = 1
            open[t] = 0
          }
      field.spreadKeeping(grown, radius, open, against, walls, kept)
      if (wallBare) field.fillIn(grown, wallBare)
      const byLabel = new Map<number, number[]>()
      for (let t = 0; t < paint.triangles; t++) {
        if (given[t] !== 0 || grown[t] === 0) continue
        let list = byLabel.get(grown[t])
        if (!list) byLabel.set(grown[t], (list = []))
        list.push(t)
      }
      for (const [label, list] of byLabel) for (const t of paint.setTriangles(list, label)) changed.push(t)
      ran = grown
    }
    painters = {
      paint,
      painted: ran,
      given,
      from: seedsOf(edgeNeighbours(paint.indices, paint.vertexPositions().length / 3), seeds, ran, given),
      who: found.map((f) => ({
        n: f.n,
        sheet: f.sheet,
        file: f.sheet < 0 || sheets.length < 2 ? null : sheets[f.sheet].picture.name,
        // A colour only seeds that keep to their part give spreads nowhere:
        // where it lies past its parts the leftover fill put it.
        keepsOnly: found.every((g) => g.hex !== f.hex || g.keep),
        spot: f.sheet < 0,
      })),
    }
    const skipped = pairCount - seeds.length
    const status =
      split > 0
        ? msg('colorize.pairParts.split', { n: split })
        : skipped > 0
          ? msg('colorize.pairParts.skipped', { n: skipped, done: seeds.length })
          : msg('colorize.pairParts.done', { n: seeds.length })
    if (changed.length === 0 && !restored) {
      useStore.getState().setStatus(seeds.length > 0 ? msg('colorize.pairParts.same') : status)
      return
    }
    if (palette !== s.palette || restored) {
      useColorize.setState({ palette: [...palette] })
      scene.setPaint(paint, palette)
    } else scene.repaint(changed)
    useColorize.getState().changed()
    commitPaint(msg('colorize.history.pairParts'))
    base.result = useColorize.getState().saved
    useStore.getState().setStatus(status)
  } catch (e) {
    useStore.getState().setError(msg('colorize.project.failed', { why: wordsOf(e) }))
  }
}

/** Who painted what, the last time the pairs painted: the label the run
 *  left on each triangle and the one its seed's part gave it, and the seed
 *  each came from (core/partColours.ts seedsOf), as the pair or spot it
 *  is. */
let painters: {
  paint: TrianglePaint
  painted: Int32Array
  given: Int32Array
  from: Int32Array
  who: { n: number; sheet: number; file: string | null; keepsOnly: boolean; spot: boolean }[]
} | null = null

/** The model's edge neighbours, kept for the paint they were found on. */
let neighboursOf: { paint: TrianglePaint; nb: Int32Array } | null = null

/** What a pair of the picture shown — or a colour spot — paints: its part,
 *  as painting at the pairs would take it now, walls and pockets as set;
 *  and the triangles its colour spread to or filled in the last time the
 *  pairs painted, beyond that part, where still so painted. Null where it
 *  has no spot on the model. */
export function pairReach(target: { kind: 'pair' | 'spot'; index: number }): { part: number[]; spread: number[] } | null {
  const s = useColorize.getState()
  const paint = s.paint
  if (!paint) return null
  const model = target.kind === 'pair' ? s.projPairs[target.index]?.model : s.projSpots[target.index]?.model
  if (!model) return null
  const tri = nearestTriangle(paint, model)
  if (tri < 0) return null
  const wallTris = wallTriangles(paint)
  let walls: Uint8Array | null = null
  let nb: Int32Array | null = null
  if (wallTris.length > 0) {
    walls = new Uint8Array(paint.triangles)
    for (const t of wallTris) walls[t] = 1
    if (neighboursOf?.paint !== paint) neighboursOf = { paint, nb: edgeNeighbours(paint.indices, paint.vertexPositions().length / 3) }
    nb = neighboursOf.nb
  }
  const radius = partRadiusOf(s, useStore.getState().modelSize)
  const part = seedPart(seamsOf(paint), tri, radius, s.partPockets ? s.partPocketShare : null, walls, nb)
  const spread: number[] = []
  if (painters && painters.paint === paint) {
    const { painted, given, from, who } = painters
    const n = target.index + 1
    const seed = who.findIndex((w) => (target.kind === 'spot' ? w.spot && w.n === n : !w.spot && w.sheet === s.projSheet && w.n === n))
    if (seed >= 0) {
      const inPart = new Uint8Array(paint.triangles)
      for (const t of part) inPart[t] = 1
      for (let t = 0; t < paint.triangles; t++)
        if (from[t] === seed && !inPart[t] && given[t] !== painted[t] && paint.node(t) === painted[t]) spread.push(t)
    }
  }
  return { part, spread }
}

/** What painted the triangle `tri`, said for the pointer over it: the pair
 *  or spot whose part it is, whose colour spread to it or filled it in;
 *  or that the pairs did not paint it, or it has been painted over since.
 *  Null with no paint. */
export function painterAt(tri: number): { text: string; muted: boolean } | null {
  const said = painterWords(tri)
  return said && { text: say(language(), said.text), muted: said.muted }
}

function painterWords(tri: number): { text: Message; muted: boolean } | null {
  const paint = useColorize.getState().paint
  if (!paint || tri < 0 || tri >= paint.triangles) return null
  if (!painters || painters.paint !== paint) return { text: msg('colorize.painter.noRun'), muted: true }
  const { painted, given, from, who } = painters
  const label = painted[tri]
  if (label === 0 || from[tri] < 0) return { text: msg('colorize.painter.none'), muted: true }
  if (paint.node(tri) !== label) return { text: msg('colorize.painter.since'), muted: true }
  const w = who[from[tri]]
  const how = given[tri] === label ? 0 : w.keepsOnly ? 2 : 1
  const { n, file } = w
  const text = w.spot
    ? msg((['colorize.painter.spot.part', 'colorize.painter.spot.spread', 'colorize.painter.spot.filled'] as const)[how], { n })
    : file
      ? msg((['colorize.painter.pair.part.of', 'colorize.painter.pair.spread.of', 'colorize.painter.pair.filled.of'] as const)[how], { n, file })
      : msg((['colorize.painter.pair.part', 'colorize.painter.pair.spread', 'colorize.painter.pair.filled'] as const)[how], { n })
  return { text, muted: false }
}

/** The model's parts, as the Part tool tells them, for the groove radius
 *  set — kept while the paint and the radius stay the same. */
let partsOf: { paint: TrianglePaint; key: string; parts: { of: Int32Array; count: number } } | null = null

/** With `pocketShare`, pockets up to that share of the part around them
 *  are folded into it, as the Part tool offers. */
function modelParts(paint: TrianglePaint, radius: number, pocketShare: number | null): { of: Int32Array; count: number } {
  const key = `${radius}|${pocketShare}`
  if (partsOf?.paint !== paint || partsOf.key !== key) {
    const field = seamsOf(paint)
    const parts = field.parts(radius)
    partsOf = { paint, key, parts: pocketShare === null ? parts : field.collapsePockets(parts, pocketShare) }
  }
  return partsOf.parts
}

/** Lay the picture onto the model, from the view taken — or the view as it
 *  is, taken now — placed by the pairs picked. */
export function projectOntoModel(host: PluginHost): void {
  const scene = paintSceneOf(host.sceneRef.current)
  const s = useColorize.getState()
  const picture = s.projPicture
  const paint = s.paint
  if (!scene || !picture || !paint) return
  try {
    const chosen = sheetView({ picture, pairs: s.projPairs, view: s.projView }, paint, () => scene.viewFrame())!
    const view = chosen.view
    const area = s.projOnlyMarked ? markedMask(host, paint) : null
    if (s.projOnlyMarked && !area) throw new MessageError(msg('colorize.project.noMarked'))
    const areaKey = `${picture.name}|${area?.key ?? 'all'}`
    // Laid again over the last laying, onto the same stretch, with nothing
    // painted since: what it painted goes first.
    let palette = s.palette
    if (last && s.saved === last.result && last.area === areaKey) {
      if (last.base) paint.restore(last.base)
      else paint.clear()
      palette = last.palette
    } else {
      last = { result: null, base: s.saved, palette: s.palette.slice(), area: areaKey }
    }
    const base = last
    const plane = new ViewPlane(view)
    const depth = new DepthBuffer(paint.vertexPositions(), paint.indices, plane)
    const pairs = completePairs(s.projPairs).map((p) => ({
      picture: [p.picture[0] * picture.cols, p.picture[1] * picture.rows] as [number, number],
      model: plane.at(p.model),
    }))
    const toPicture = fitPicture(pairs, depth.box, picture.cols, picture.rows)
    const groups = colourGroups()
    if (!groups || groups.colours.length === 0) throw new MessageError(msg('colorize.plate.empty', { file: picture.name }))
    const sampler = new PictureSampler(pixelsOf(picture), picture.cols, picture.rows, groups.colours)
    // Each colour painted as its group's head; one left out, not at all.
    const heads = [...new Set(groups.of.filter((g) => g >= 0))]
    if (heads.length === 0) throw new MessageError(msg('colorize.project.allLeftOut'))
    const headLabel = new Map<number, number>()
    if (s.projUsePalette) for (const h of heads) headLabel.set(h, h + 1)
    else {
      const merged = mergeColours(palette, heads.map((h) => groups.colours[h]))
      palette = merged.palette
      heads.forEach((h, i) => headLabel.set(h, merged.labels[i + 1]))
    }
    const labels = [0, ...groups.of.map((g) => (g >= 0 ? headLabel.get(g)! : 0))]
    const only = area?.mask ?? null
    const projection = { view: plane, toPicture, sampler, labels, depth: s.projThrough ? null : depth, only }
    let changed: number[]
    let status: ReturnType<typeof msg>
    if (s.projByPart) {
      const parts = modelParts(paint, partRadiusOf(s, useStore.getState().modelSize), s.partPockets ? s.partPocketShare : null)
      const votes = voteParts(paint, projection, parts, s.projPatternShare, only, s.projAgree)
      const whole = paintParts(paint, parts, votes, only)
      // The parts that wear a pattern keep it, laid pixel by pixel within
      // them alone.
      const patterned = whole.patterned > 0 ? projectPicture(paint, { ...projection, only: whole.pattern }) : []
      changed = [...new Set([...whole.changed, ...patterned])]
      status =
        whole.whole + whole.patterned > 0
          ? msg('colorize.project.byPart.done', { whole: whole.whole, pattern: whole.patterned })
          : msg('colorize.project.none')
    } else {
      changed = projectPicture(paint, projection)
      status = changed.length > 0 ? msg('colorize.project.done', { n: changed.length }) : msg('colorize.project.none')
    }
    // The view as it was, kept so turning it does not move the next laying;
    // one worked out from the pairs is worked out again from them.
    useColorize.setState({ palette: [...palette], ...(chosen.from === 'screen' ? { projView: view } : {}) })
    scene.setPaint(paint, palette)
    useColorize.getState().changed()
    commitPaint(msg('colorize.history.project'))
    base.result = useColorize.getState().saved
    useStore.getState().setStatus(status)
  } catch (e) {
    useStore.getState().setError(msg('colorize.project.failed', { why: wordsOf(e) }))
  }
}

/** Give the bare surface the colour of the nearest painted surface — within
 *  the marking, if anything is marked. One step of undo. */
export function spreadBare(host: PluginHost): void {
  const scene = paintSceneOf(host.sceneRef.current)
  const paint = useColorize.getState().paint
  if (!scene || !paint) return
  const area = markedMask(host, paint)
  const changed = spreadColours(paint, area?.mask ?? null)
  if (changed.length === 0) {
    useStore.getState().setStatus(msg(paint.painted ? 'colorize.spread.none' : 'colorize.spread.nothing'))
    return
  }
  scene.repaint(changed)
  useColorize.getState().changed()
  commitPaint(msg('colorize.history.spread'))
  useStore.getState().setStatus(msg('colorize.spread.done', { n: changed.length }))
}

/** The picture's pixels by colour, for the colours it is read in now —
 *  kept for the next click while those stay as they are. */
let patches: { key: string; labels: Uint8Array; colours: Hex[] } | null = null

function pictureLabels(): { labels: Uint8Array; colours: Hex[] } | null {
  const s = useColorize.getState()
  const picture = s.projPicture
  if (!picture) return null
  const c = pictureColours()
  if (!c) return null
  if (patches?.key !== c.key) patches = { key: c.key, labels: pixelLabels(pixelsOf(picture), picture.cols, picture.rows, c.colours), colours: c.colours }
  return patches
}

/** Clicks on the picture pick patches of colour, or place pairs again. */
export function setRegionPick(on: boolean): void {
  if (on) cancelPair()
  useColorize.setState({ projPickRegion: on, projRegion: null })
}

/** Pick the patch of colour at (u, v) on the picture — shares of its width
 *  and height — show it, and take its colour in hand, the Part tool armed
 *  to paint the part of the model it belongs on. */
export function pickRegion(u: number, v: number): void {
  const s = useColorize.getState()
  const picture = s.projPicture
  const read = pictureLabels()
  if (!picture || !read) return
  const region = pictureRegion(read.labels, picture.cols, picture.rows, u * picture.cols, v * picture.rows)
  if (!region) {
    useColorize.setState({ projRegion: null })
    return
  }
  // A shade joined to another colour takes that colour.
  const head = colourGroups()?.of[region.label - 1] ?? -1
  const colour = head >= 0 ? head : region.label - 1
  let palette = s.palette
  let index = colour
  // Read in the palette's colours, the colour is the palette's already.
  if (!s.projUsePalette) {
    const merged = mergeColours(palette, [read.colours[colour]])
    palette = merged.palette
    index = merged.labels[1] - 1
  }
  useColorize.setState({
    palette: palette === s.palette ? s.palette : [...palette],
    active: index,
    erase: false,
    // The part of the model it belongs on, shown under the cursor before
    // a click paints it; the fill, if in hand, serves as well.
    tool: s.tool === 'fill' || s.tool === 'part' ? s.tool : 'part',
    projRegion: { mask: region.mask, colour: index },
  })
  useStore.getState().setStatus(msg('colorize.region.picked'))
}

/** A new scan: the pairs' spots on the model, and the view taken, belonged
 *  to the last. */
export function forgetModel(): void {
  last = null
  lastPairs = null
  // Every picture's: the pictures stay, for the new model.
  const sheets = useColorize.getState().projSheets.map((sh) => ({ ...sh, pairs: [], view: null }))
  useColorize.setState({ projSheets: sheets, projPairs: [], projStep: null, projView: null, projSpots: [], projWalls: [], projWallDrawing: false, projWallFrom: null, projSpotting: false })
}

/** The walls drawn, as the triangles they cover, each wall of two dots or
 *  more — kept while the paint, the radius and the dots stay the same. */
let walled: { paint: TrianglePaint; key: string; tris: number[] } | null = null

export function wallTriangles(paint: TrianglePaint): number[] {
  const s = useColorize.getState()
  const radius = partRadiusOf(s, useStore.getState().modelSize)
  const walls = s.projWalls.filter((w) => w.dots.length >= 2)
  const key = `${radius}|${JSON.stringify(walls)}`
  if (walled?.paint === paint && walled.key === key) return walled.tris
  const field = seamsOf(paint)
  const all = new Set<number>()
  // Every wall closed round, those drawn before walls were always rings too:
  // one left open lets the colours round its ends.
  for (const w of walls) for (const t of field.wall(w.dots.map((at) => nearestTriangle(paint, at)), radius, true)) all.add(t)
  walled = { paint, key, tris: [...all] }
  return walled.tris
}
