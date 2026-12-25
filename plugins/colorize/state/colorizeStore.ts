// SPDX-License-Identifier: AGPL-3.0-only
// The Colourise workspace's state: the palette, the colour in hand, the tool,
// and the colours painted on the scan (core/trianglePaint.ts).
//
// The paint itself is changed in place — a scan's worth of labels is too much
// to copy on every dab — by whoever paints (the brush in the viewport, the
// panel's buttons), who then calls `changed` so that what reads it looks
// again. A change finished — a stroke, a fill, a click of a button — is
// committed: `saved` becomes a snapshot of the paint, inside one step of the
// undo history, and that snapshot is what the history keeps and a project
// writes (see app/colorizeHistory.ts).

import { create } from 'zustand'
import { FACE_ANGLE_DEFAULT, FACE_ANGLE_RANGE } from '../../../src/state/markStore'
import { DEFAULT_PALETTE, hexToRgb, MAX_COLOURS, type Hex } from '../../../src/paint/palette'
import type { PaintSnapshot, TrianglePaint } from '../../../src/paint/trianglePaint'
import type { FileColours } from '../core/fileColours'
import type { PictureSampler } from '../core/imagePlate'
import type { ViewFrame } from '../core/pictureMapping'
import type { Vec3 } from '../../../src/core/types'

/** A picture to lay onto the model (core/pictureMapping.ts): its pixels, as
 *  read, and a link to show it by. */
export interface ProjectionPicture {
  name: string
  /** An object URL of the picture as opened, for the panel to show. */
  url: string
  rgba: Uint8ClampedArray | Uint8Array
  cols: number
  rows: number
}

/** A spot on the picture — shares of its width and height, from the top
 *  left — and the same spot on the model, in the scan's frame; either
 *  waiting to be picked. */
export interface ProjectionPair {
  picture: [number, number] | null
  model: Vec3 | null
  /** The colour the pair paints its part, set by hand where the picture's
   *  lighting misleads — a shaded tooth read as lavender; left unset, it
   *  is read off the picture. */
  colour?: Hex
  /** The pair paints its part and no further: its colour does not spread
   *  over the bare surface round it — a tie's red, an eye's white — but
   *  for what no spreading colour reaches. Set by hand; unset, it keeps
   *  when its colour's patch of the picture is small (projKeepShare). */
  keep?: boolean
}

/** A spot on the model and the colour it paints, chosen by hand; null till
 *  one is. `keep` as a pair's, but unset it spreads: no picture tells. */
export interface ColourSpot {
  model: Vec3
  colour: Hex | null
  keep?: boolean
}

/** A wall on the model: the dots clicked along it, joined along the grooves
 *  between them, and — a ring — closed from its last dot to its first the
 *  other way round, round the back of a wrist or an ankle. Every wall drawn
 *  now is a ring: one left open let the colours round its ends. */
export interface ProjectionWall {
  dots: Vec3[]
  ring: boolean
}

/** The walls once drawing stops: the one drawn — the last — put back in its
 *  place if it was being edited, and any of fewer than two dots, no wall,
 *  gone. */
export function wallsDone(s: Pick<ColorizeState, 'projWalls' | 'projWallDrawing' | 'projWallFrom'>): ProjectionWall[] {
  const walls = s.projWalls.slice()
  if (s.projWallDrawing && s.projWallFrom !== null && walls.length > 0) {
    const edited = walls.pop()!
    walls.splice(Math.min(s.projWallFrom, walls.length), 0, edited)
  }
  return walls.filter((w) => w.dots.length >= 2)
}

/** One of the pictures of a model — its front, its back — with its own
 *  pairs, colour groups and view. */
export interface ProjectionSheet {
  picture: ProjectionPicture
  pairs: ProjectionPair[]
  groups: ColourGroups | null
  view: ViewFrame | null
}

/** Each pair's colour, on the picture and on the model alike. */
export const PAIR_COLOURS = ['#ff3b30', '#34c759', '#007aff', '#ffcc00', '#af52de', '#00c7be', '#ff9500', '#ff2d55']
/** A colour spot with no colour chosen yet, and a wall, its dots and line,
 *  drawn on the model. */
export const SPOT_UNSET = '#9e9e9e'
export const WALL_COLOUR = '#ffffff'

export const PROJECTION_DEFAULTS = { colours: 4, patternShare: 0.25, agree: 0.5, keepShare: 0.03 }
export const PROJECTION_RANGE = {
  colours: { min: 1, max: 16 },
  patternShare: { min: 0.05, max: 0.5 },
  agree: { min: 0, max: 1 },
  keepShare: { min: 0, max: 0.3 },
}

/** The formats the painted scan is saved in: a 3MF, each triangle's colour
 *  from a colour group — what Bambu Studio and most 3MF readers take — or
 *  an OBJ with a colour on each vertex, which PrusaSlicer reads. */
export type ColourFormat = '3mf' | 'obj'

/** How the picture's colours are taken, for the colours it is read in now
 *  (`key`): for each, the colour of its group — the first of the group, the
 *  most common — or −1 for one left out, a background say. A shadow joined
 *  to the colour it darkens is painted in that colour. */
export interface ColourGroups {
  key: string
  of: number[]
}

export interface PlatePixels {
  rgba: Uint8ClampedArray | Uint8Array
  cols: number
  rows: number
}

/** The colours found in the picture of a plate — or in the coloured 3MF the
 *  scan came in — as many as asked, and the place in the palette of the colour each is painted in: several at one
 *  place are joined, −1 is left out. A colour of the palette none is painted
 *  in was added by hand. Never changed in place. */
export interface PlateInks {
  /** The picture's key, or the file's colours'. */
  picture: string
  /** How many colours were asked for; a plain picture may hold fewer. */
  count: number
  colours: readonly Hex[]
  of: readonly number[]
  /** Those held as they are when another number is asked for, by their place
   *  in `colours`, and the one each of the picture's or the file's own
   *  colours goes with — the nearest unless said (core/heldInks.ts). */
  locked?: readonly number[]
  at?: Int32Array
  loose?: Uint8Array
}

/** The fine brush, which cuts the scan's triangles where its edge crosses
 *  them; the fill, which recolours the stretch of one colour clicked, up to
 *  other colours and, if asked, sharp edges; or the app's marking tools,
 *  which paint whole triangles. */
export type ColorizeTool = 'brush' | 'fill' | 'part' | 'mark'

/** The groove radius parts are told apart by until another is set, as a
 *  share of the part's size. */
export const PART_RADIUS_SHARE = 1 / 25
/** The range it is set over, as shares of the part's size. */
export const PART_RADIUS_RANGE = { min: 1 / 1000, max: 1 / 4 }

/** A pocket — a stretch a part closes round — is offered to fold into the
 *  part up to this share of the part's triangles. */
export const POCKET_SHARE_DEFAULT = 0.1
export const POCKET_SHARE_RANGE = { min: 0.01, max: 0.5 }
/** Parts shaped alike, by default, when every measure of their shapes is
 *  within this share of the other's (core/partShapes.ts unlike). */
export const ALIKE_SHARE_DEFAULT = 0.3
export const ALIKE_SHARE_RANGE = { min: 0.05, max: 1 }

/** A plate made from a picture, until set otherwise: millimetres across
 *  (x), deep (y) and thick (z), colours, and the picture's pixels read
 *  across its longer side. */
export const PLATE_DEFAULTS = { width: 100, depth: 100, thickness: 2, colours: 4, detail: 400 }
export const PLATE_RANGE = {
  width: { min: 1, max: 2000 },
  depth: { min: 1, max: 2000 },
  thickness: { min: 0.1, max: 100 },
  colours: { min: 1, max: 16 },
  // The plate's grid is a cell to four pixels, cut finer only along the
  // colours' boundaries: 2000 across is a grid of 500.
  detail: { min: 8, max: 2000 },
}

/** The angle the fill stops at until another is set: an edge sharper than
 *  this is an edge of the part — the angle the app's Face marking takes. */
export const FILL_ANGLE_DEFAULT = FACE_ANGLE_DEFAULT
/** The range the angle is set over: the Face marking's, whose fields the
 *  panel shares. A fill that should cross every edge has the limit off. */
export const FILL_ANGLE_RANGE = FACE_ANGLE_RANGE

/** The marking's and the brush's colour should the colour in hand not read
 *  as one — setColour refuses such a value, so this is only a guard. */
export const MARK_FALLBACK: Hex = '#8b9099'

export interface ColorizeState {
  palette: Hex[]
  /** The palette's index of the colour in hand. */
  active: number
  tool: ColorizeTool
  /** The brush and the fill take colour off rather than laying it down. */
  erase: boolean
  /** The fill stops at edges sharper than `fillAngle`, degrees. */
  fillByAngle: boolean
  fillAngle: number
  /** The Part tool's groove radius: grooves tighter than this are seams
   *  between parts. Null: PART_RADIUS_SHARE of the part's size. */
  partRadius: number | null
  /** Pockets inside a part — the hollows of modelled fur, say — offered to
   *  fold into it, up to `partPocketShare` of its triangles each; also
   *  folded into the parts a picture is laid by. */
  partPockets: boolean
  partPocketShare: number
  /** A part clicked that waits for what becomes of its pockets: how many,
   *  and how many are folded in; null when none waits. */
  pocketChoice: { count: number; collapsed: number } | null
  /** The Part tool finds the parts shaped like the one clicked, alike
   *  within `partAlikeShare`, and offers them to paint with it. */
  partAlike: boolean
  partAlikeShare: number
  /** A part clicked that waits with those shaped like it: how many were
   *  found, how many are to be painted; null when none waits. */
  alikeChoice: { count: number; chosen: number } | null
  /** The name of the scan that is a plate made from a picture — its
   *  settings are shown only while it is the scan; null for none. */
  plateScan: string | null
  /** The colours the scan's file came in, a coloured 3MF's; null for none.
   *  How many of its triangles were found on the scan, how many not. */
  fileColours: (FileColours & { found: number; missed: number }) | null
  /** The scan is painted in its file's colours once they are read. Not so
   *  for one whose paint is settled already: a project's, or one an undo
   *  brought back. */
  fileTake: boolean
  /** The paint and the palette as the file's colours gave them on opening:
   *  while they are these, nothing here would be lost with the scan. */
  asOpened: { paint: PaintSnapshot | null; palette: readonly Hex[] } | null
  /** The format the painted scan is saved in. */
  exportFormat: ColourFormat
  /** A plate made from a picture: its size across (x), deep (y) and thick
   *  (z), the colours the picture is brought down to, and its pixels read
   *  across the longer side. With `plateKeepShape` the depth follows the
   *  picture's proportions; without, the picture is stretched to it. */
  plateWidth: number
  plateDepth: number
  plateThickness: number
  plateKeepShape: boolean
  plateColours: number
  plateDetail: number
  /** The name of the last picture made into a plate, which Make again
   *  makes anew; null for none yet. */
  plateFrom: string | null
  /** That picture's pixels: as the plate's top is painted from them,
   *  `detail`, and as its colours are found in, the same whatever the
   *  detail; `key` tells it from the one before. */
  platePicture: { key: string; colour: PlatePixels; detail: PlatePixels } | null
  /** How the palette stands to the picture of the plate; null for none. A
   *  part of the undo history, as the palette is. */
  plate: PlateInks | null
  /** The picture of a plate being opened, waiting for the workspace to read
   *  its paint: how to read it, how finely to cut the top, and the plate's
   *  triangle count, to know it by. */
  pendingPlate: { sampler: PictureSampler; palette: Hex[]; plate?: PlateInks; depth: number; triangles: number } | null
  /** Every picture of the model, in the order opened. The one shown,
   *  `projSheet`, lives in projPicture, projPairs, projGroups and projView
   *  while it is shown — its entry here is as it was when last left. */
  projSheets: ProjectionSheet[]
  /** The picture shown, its place in projSheets; −1 for none. */
  projSheet: number
  /** The picture shown, to lay onto the model, or none. */
  projPicture: ProjectionPicture | null
  /** The direction it is thrown along, taken from the view; null till then. */
  projView: ViewFrame | null
  /** The direction is worked out from the pairs (core/pictureView.ts) where
   *  they are enough, in place of one taken from the view. */
  projViewFromPairs: boolean
  /** A pair not set by hand keeps to its part when its colour's patch of
   *  the picture covers less than this share of the figure; 0, none does. */
  projKeepShare: number
  /** The pairs of points that place it. */
  projPairs: ProjectionPair[]
  /** A pair's spot being picked: on either first ('either'), then on the
   *  one still to pick. */
  projStep: 'either' | 'picture' | 'model' | null
  /** Spots on the model given a colour by hand, with no spot on a picture —
   *  the base, the back, what no picture shows — painting their parts and
   *  spreading as a pair does. Of the model, not of any one picture. */
  projSpots: ColourSpot[]
  /** Walls drawn on the model: no colour spreads across one. */
  projWalls: ProjectionWall[]
  /** Clicks on the model add dots to the last wall. */
  projWallDrawing: boolean
  /** Clicks on the model place colour spots, each in the colour in hand —
   *  no picture needed. */
  projSpotting: boolean
  /** A press held on the model while spots or pairs are placed: its spot
   *  there, and where on the page the palette opens over it (ui/SpotPalette). */
  projSpotHold: { model: Vec3; x: number; y: number } | null
  /** The place in the list the wall being drawn came from, being edited;
   *  null for a new one. */
  projWallFrom: number | null
  /** The colours the picture is brought down to and added to the palette;
   *  with `projUsePalette`, the palette's own colours are matched instead. */
  projColours: number
  projUsePalette: boolean
  /** Thrown straight through the model, its far side painted too, rather
   *  than only onto what the view sees. */
  projThrough: boolean
  /** Laid only onto the triangles marked with the app's marking tools — an
   *  arm posed otherwise than in the picture, laid from its own view and
   *  pairs. */
  projOnlyMarked: boolean
  /** Laid by the model's parts (core/partColours.ts): each part takes the
   *  colour covering most of it, whole — unless its second colour covers
   *  `projPatternShare` of it or more, when it keeps the picture's pattern. */
  projByPart: boolean
  projPatternShare: number
  /** How much each part goes by its neighbours' colours, 0 to 1 — see
   *  voteParts. */
  projAgree: number
  /** Painting at the pairs spreads their colours over the rest of the bare
   *  surface, along the grooves (SeamField.grow). */
  projPairSpread: boolean
  /** The pointer over the model says which pair or spot painted the
   *  triangle under it, the last time the pairs painted. */
  projShowPainter: boolean
  /** The marks of the pairs, colour spots and wall dots drawn on the model.
   *  Off, they are hidden to see the paint under them — but shown again
   *  while pairs, spots or a wall are being placed, to see where. */
  projShowMarks: boolean
  /** The pair of the picture shown, or the colour spot, under the pointer —
   *  on the model or in the panel — whose reach the model shows. */
  projHover: { kind: 'pair' | 'spot'; index: number } | null
  /** The picture's colours joined and left out; null, or another key, for
   *  each its own with the background left out. */
  projGroups: ColourGroups | null
  /** A click on the picture picks the patch of colour it lands in, to paint
   *  a part of the model with, rather than placing a pair. */
  projPickRegion: boolean
  /** The patch picked, shown over the picture: a mask of its pixels at the
   *  picture's size as read, and the palette's index of its colour. */
  projRegion: { mask: Uint8Array; colour: number } | null
  /** The colours on the scan, changed in place; null with no scan, or none
   *  read yet — the workspace reads it off the scan when first opened. */
  paint: TrianglePaint | null
  /** The paint as last committed: what the undo history and a project hold.
   *  Null for bare. */
  saved: PaintSnapshot | null
  /** A snapshot waiting for the paint it belongs to — put back by an undo or
   *  read from a project before the workspace read the scan's paint. */
  pending: PaintSnapshot | null
  /** Rises with every change of the paint: what the panel reads it again on. */
  version: number
  /** Rises when the paint is put back whole — an undo, a project opened:
   *  what the viewport draws it again on. */
  restored: number
  /** A stroke of the brush is under way: no undo moves the paint under it. */
  stroking: boolean

  setActive: (index: number) => void
  /** Give a colour of the palette another value; everything painted with it
   *  follows. A step of the undo history. */
  setColour: (index: number, hex: Hex) => void
  /** Add a colour to the palette and take it in hand — the first of the
   *  usual colours not in it yet, or a grey. A step of the undo history. */
  addColour: () => void
  setTool: (tool: ColorizeTool) => void
  setErase: (erase: boolean) => void
  setFillByAngle: (on: boolean) => void
  setFillAngle: (degrees: number) => void
  setPartRadius: (radius: number | null) => void
  setPartPockets: (settings: { on?: boolean; share?: number }) => void
  setPartAlike: (settings: { on?: boolean; share?: number }) => void
  setPlate: (settings: Partial<Pick<ColorizeState, 'plateWidth' | 'plateDepth' | 'plateThickness' | 'plateKeepShape' | 'plateColours' | 'plateDetail'>>) => void
  setProjection: (
    settings: Partial<Pick<ColorizeState, 'projColours' | 'projUsePalette' | 'projThrough' | 'projOnlyMarked' | 'projByPart' | 'projPatternShare' | 'projAgree' | 'projPairSpread' | 'projViewFromPairs' | 'projKeepShare' | 'projShowPainter' | 'projShowMarks'>>,
  ) => void
  /** The paint of a scan, or none — a snapshot waiting for it put back. */
  attach: (paint: TrianglePaint | null) => void
  /** The paint was changed in place. */
  changed: () => void
  /** The change made is finished: keep a snapshot of the paint. Call inside
   *  historyAction, which records it as a step. */
  commit: () => void
  /** Put a snapshot back — or bare, with null — and a palette, with how it
   *  stands to a plate's picture. */
  restore: (snapshot: PaintSnapshot | null, palette?: readonly Hex[], plate?: PlateInks | null) => void
}

export const useColorize = create<ColorizeState>((set, get) => ({
  palette: [...DEFAULT_PALETTE],
  active: 0,
  tool: 'brush',
  erase: false,
  fillByAngle: true,
  fillAngle: FILL_ANGLE_DEFAULT,
  partRadius: null,
  partPockets: true,
  partPocketShare: POCKET_SHARE_DEFAULT,
  partAlike: false,
  partAlikeShare: ALIKE_SHARE_DEFAULT,
  alikeChoice: null,
  pocketChoice: null,
  plateScan: null,
  fileColours: null,
  fileTake: true,
  asOpened: null,
  exportFormat: '3mf',
  plateWidth: PLATE_DEFAULTS.width,
  plateDepth: PLATE_DEFAULTS.depth,
  plateThickness: PLATE_DEFAULTS.thickness,
  plateKeepShape: true,
  plateColours: PLATE_DEFAULTS.colours,
  plateDetail: PLATE_DEFAULTS.detail,
  plateFrom: null,
  platePicture: null,
  plate: null,
  pendingPlate: null,
  projSheets: [],
  projSheet: -1,
  projPicture: null,
  projView: null,
  projViewFromPairs: true,
  projShowPainter: false,
  projShowMarks: true,
  projHover: null,
  projKeepShare: PROJECTION_DEFAULTS.keepShare,
  projPairs: [],
  projStep: null,
  projSpots: [],
  projWalls: [],
  projWallDrawing: false,
  projSpotting: false,
  projSpotHold: null,
  projWallFrom: null,
  projColours: PROJECTION_DEFAULTS.colours,
  projUsePalette: false,
  projThrough: false,
  projOnlyMarked: false,
  projByPart: true,
  projPatternShare: PROJECTION_DEFAULTS.patternShare,
  projAgree: PROJECTION_DEFAULTS.agree,
  projPairSpread: true,
  projGroups: null,
  projPickRegion: false,
  projRegion: null,
  paint: null,
  saved: null,
  pending: null,
  version: 0,
  restored: 0,
  stroking: false,

  setActive: (active) => set((s) => (active >= 0 && active < s.palette.length ? { active, erase: false } : {})),
  setColour: (index, hex) =>
    set((s) => {
      if (index < 0 || index >= s.palette.length || !hexToRgb(hex)) return {}
      const palette = s.palette.slice()
      palette[index] = hex.toLowerCase()
      return { palette }
    }),
  addColour: () =>
    set((s) => {
      if (s.palette.length >= MAX_COLOURS) return {}
      const has = (h: string) => s.palette.some((p) => p.toLowerCase() === h.toLowerCase())
      const hex = DEFAULT_PALETTE.find((h) => !has(h)) ?? MARK_FALLBACK
      return { palette: [...s.palette, hex], active: s.palette.length, erase: false }
    }),
  setTool: (tool) => set({ tool }),
  setErase: (erase) => set({ erase }),
  setFillByAngle: (fillByAngle) => set({ fillByAngle }),
  setFillAngle: (degrees) =>
    set({ fillAngle: Math.min(FILL_ANGLE_RANGE.max, Math.max(FILL_ANGLE_RANGE.min, Number.isFinite(degrees) ? degrees : FILL_ANGLE_DEFAULT)) }),
  setPartRadius: (radius) => set({ partRadius: radius !== null && radius > 0 && Number.isFinite(radius) ? radius : null }),
  setPartAlike: ({ on, share }) =>
    set((s) => ({
      partAlike: on ?? s.partAlike,
      partAlikeShare:
        share === undefined || !Number.isFinite(share) ? s.partAlikeShare : Math.min(ALIKE_SHARE_RANGE.max, Math.max(ALIKE_SHARE_RANGE.min, share)),
    })),
  setPartPockets: ({ on, share }) =>
    set((s) => ({
      partPockets: on ?? s.partPockets,
      partPocketShare:
        share === undefined || !Number.isFinite(share) ? s.partPocketShare : Math.min(POCKET_SHARE_RANGE.max, Math.max(POCKET_SHARE_RANGE.min, share)),
    })),
  setPlate: (p) =>
    set((s) => {
      const fit = (v: number | undefined, was: number, lo: number, hi: number, whole = false) =>
        v === undefined || !Number.isFinite(v) ? was : Math.min(hi, Math.max(lo, whole ? Math.round(v) : v))
      return {
        plateWidth: fit(p.plateWidth, s.plateWidth, PLATE_RANGE.width.min, PLATE_RANGE.width.max),
        plateDepth: fit(p.plateDepth, s.plateDepth, PLATE_RANGE.depth.min, PLATE_RANGE.depth.max),
        plateKeepShape: p.plateKeepShape ?? s.plateKeepShape,
        plateThickness: fit(p.plateThickness, s.plateThickness, PLATE_RANGE.thickness.min, PLATE_RANGE.thickness.max),
        plateColours: fit(p.plateColours, s.plateColours, PLATE_RANGE.colours.min, PLATE_RANGE.colours.max, true),
        plateDetail: fit(p.plateDetail, s.plateDetail, PLATE_RANGE.detail.min, PLATE_RANGE.detail.max, true),
      }
    }),
  setProjection: (p) =>
    set((s) => ({
      projColours:
        p.projColours === undefined || !Number.isFinite(p.projColours)
          ? s.projColours
          : Math.min(PROJECTION_RANGE.colours.max, Math.max(PROJECTION_RANGE.colours.min, Math.round(p.projColours))),
      projUsePalette: p.projUsePalette ?? s.projUsePalette,
      projThrough: p.projThrough ?? s.projThrough,
      projOnlyMarked: p.projOnlyMarked ?? s.projOnlyMarked,
      projByPart: p.projByPart ?? s.projByPart,
      projPairSpread: p.projPairSpread ?? s.projPairSpread,
      projViewFromPairs: p.projViewFromPairs ?? s.projViewFromPairs,
      projShowPainter: p.projShowPainter ?? s.projShowPainter,
      projShowMarks: p.projShowMarks ?? s.projShowMarks,
      projKeepShare:
        p.projKeepShare === undefined || !Number.isFinite(p.projKeepShare)
          ? s.projKeepShare
          : Math.min(PROJECTION_RANGE.keepShare.max, Math.max(PROJECTION_RANGE.keepShare.min, p.projKeepShare)),
      projPatternShare:
        p.projPatternShare === undefined || !Number.isFinite(p.projPatternShare)
          ? s.projPatternShare
          : Math.min(PROJECTION_RANGE.patternShare.max, Math.max(PROJECTION_RANGE.patternShare.min, p.projPatternShare)),
      projAgree:
        p.projAgree === undefined || !Number.isFinite(p.projAgree)
          ? s.projAgree
          : Math.min(PROJECTION_RANGE.agree.max, Math.max(PROJECTION_RANGE.agree.min, p.projAgree)),
    })),
  attach: (paint) =>
    set((s) => {
      if (!paint) return { paint: null, saved: null, fileColours: null, fileTake: true, asOpened: null, version: s.version + 1 }
      // What waits for this paint is put back on it; a snapshot of another
      // mesh is let go.
      const waiting = s.pending ?? s.saved
      const fits = waiting !== null && paint.restore(waiting)
      return { paint, saved: fits ? waiting : null, pending: null, version: s.version + 1, restored: s.restored + 1 }
    }),
  changed: () => set((s) => ({ version: s.version + 1 })),
  commit: () => {
    const paint = get().paint
    if (paint) set({ saved: paint.painted ? paint.snapshot() : null })
  },
  restore: (snapshot, palette, plate = null) =>
    set((s) => {
      const next: Partial<ColorizeState> = { restored: s.restored + 1, version: s.version + 1 }
      if (palette) {
        next.palette = [...palette]
        next.plate = plate
      }
      if (!s.paint) return { ...next, pending: snapshot, saved: snapshot }
      if (!snapshot) s.paint.clear()
      else if (!s.paint.restore(snapshot)) return next
      return { ...next, saved: snapshot, pending: null }
    }),
}))

/** The colour in hand, as the marking and the brush's ring are drawn. */
export function handColour(s: Pick<ColorizeState, 'palette' | 'active'>): Hex {
  const hex = s.palette[s.active]
  return hex && hexToRgb(hex) ? hex : MARK_FALLBACK
}

/** The angle the fill stops at, or null for none. */
export function fillLimit(s: Pick<ColorizeState, 'fillByAngle' | 'fillAngle'>): number | null {
  return s.fillByAngle ? s.fillAngle : null
}

/** The groove radius the Part tool tells parts apart by, for a part this
 *  size. */
export function partRadiusOf(s: Pick<ColorizeState, 'partRadius'>, modelSize: number): number {
  return s.partRadius ?? Math.max(modelSize, 1e-6) * PART_RADIUS_SHARE
}

/** The label the colour in hand paints with: its place in the palette, from 1. */
export function handLabel(s: Pick<ColorizeState, 'active'>): number {
  return s.active + 1
}

/** A panel row's pointer handlers that show, while the pointer is on it,
 *  what the pair or colour spot it is for paints. */
export function reachOf(kind: 'pair' | 'spot', index: number) {
  return {
    onMouseEnter: () => useColorize.setState({ projHover: { kind, index } }),
    onMouseLeave: () => {
      const was = useColorize.getState().projHover
      if (was?.kind === kind && was.index === index) useColorize.setState({ projHover: null })
    },
  }
}
