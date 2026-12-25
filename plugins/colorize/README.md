<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Colourise

The Colourise workspace, as a plugin — see [../README.md](../README.md) for
what a plugin is. It is marked `beta`, so it is left out until switched on in
Settings.

## Painting a scan

Pick a colour in the palette. The picker beside it gives the colour in hand
another value, and everything already painted with it follows. Then paint in
one of two ways:

- **Brush** paints a round dab wherever you drag, with a clean edge. A
  triangle the brush's edge runs across is cut finer for the paint, so a face
  exported as two triangles takes a round dab as well as a dense scan does.
  The size is the app's brush size. The right button, Alt or **Erase** takes
  the colour off; Shift-drag turns the view.
- **Fill** gives the colour in hand to everything joined to the spot clicked
  that wears the same colour as it — bare or painted — up to where another
  colour starts, so a ring painted with the brush holds it in. **Stop at
  sharp edges** (on, at 30°, to start) keeps it from crossing an edge where
  the surface turns by more than the angle from one triangle to the next: a
  click on a box fills one face. Off, it goes round every edge. **Erase**
  makes it take the colour off. A click fills; a drag still turns the view.
- **Part** shows the part under the cursor, up to the grooves and inside
  corners around it, and a click gives it the colour in hand whatever it
  wore: a glove up to its cuff, a casting up to its parting line. **Seams:
  grooves tighter than** sets how tight a groove must be to part two parts —
  a 25th of the part's size to start; smaller finds only the sharpest
  seams. An inside corner sharper than 30° is always a seam. The part is
  painted by whole triangles, so its edge follows the scan's triangles along
  the groove's bottom.
- **Whole triangles** marks with the app's **Window**, **Brush**, **Lasso**
  or **Face**, and **Paint marked** (or **Enter**) gives every triangle
  marked at all three corners the colour; **Remove colour** takes it off.
  Face takes a whole face of a CAD export in one click.

**Part from a picture** makes a flat plate of a PNG, JPEG or other picture
and opens it as the scan: X, Y and Z as set — Y from the picture's
proportions unless that is turned off, when the picture is stretched to it
— and its top painted in the picture's colours brought down to the number
set, one for each filament. **Make again** makes the last picture's plate
anew at the sizes set now, in the palette it has (what was painted on it by
hand goes). The palette under Paint is the picture's colours (`PlateInks`,
`ui/PaletteRow.tsx`): **Colours** finds another number of them and paints the
plate's top in them there and then, **Same colour** and **Apart** join shades
and part them, and − leaves one out, shown faded to be taken again. Joining
and leaving out change the paint as it is, hand painting kept; parting and
taking again paint only where the plate wears the joined colour, or is bare.
Each is one step of undo. While the plate is the scan, the panel leaves out
**A picture of the model** and **Colour spots and walls**, which are for
models with parts. The colours are found in the picture at up to 1000
pixels, whatever the plate's detail. The
picture is shrunk by the browser to **Pixels across** on its longer side.
The colours are found by k-means over the picture's distinct colours, each
weighed by its pixels, started from the most common and then each next the
furthest from those chosen, so the same picture gives the same colours
every time; the palette becomes those colours, the most common first.

The plate's top is a grid of a cell to 4 × 4 pixels, and each of its
triangles is cut into quarters, down to half a pixel, only where the
picture's colours change across it — tried at its corners, the middles of
its edges and its middle — each piece taking the colour at its middle. The
picture is read between its pixels: the colour blended from the four round
the place, then the nearest of the palette's, so an edge between two
colours runs along a smooth line through the pixels rather than their
staircase, and a pixel's corner is rounded off. A 1000-pixel picture paints
in about 0.2 s and exports as about 300,000 triangles, where a pair a pixel
would make 4 million. Detail the picture does not have cannot be made: a
small, blurry or noisy picture is worth cleaning up or replacing first, and
a picture to be traced into true curves wants a vector tool before it comes
here (`core/imagePlate.ts`, `app/imagePlate.ts`). The plate is a closed mesh,
opened as an STL in millimetres; once the workspace has read it, its top is
painted by where each triangle lies, whatever order or place opening gave
it, as one step of undo. From there it is a scan like any other: paint over
it, keep it in a project, Export 3MF.

**A coloured 3MF** — opened here, dropped on the window, or the scan already
when the workspace is opened, or opened in another one — is painted in its own
colours at once (`app/openColoured.ts`), so Rig and Assemble have them too. The
colours are read from the scan's own file and found on its triangles
(`core/importColours.ts`). They are the palette and the paint: all of them, or
the closest 64 to a file with more. That is how the model opens, not a step of
undo. **Clear all** starts without them, and **Colours** brings them down to the number of
filaments there are, by the same k-means as a picture's, each colour weighed
by the surface it covers (`core/fileColours.ts`). The colours are always
found in the file's, so going up again gives back what going down joined, but
never more than the file has. What was painted by hand stays: a triangle that
wears another colour than its file's gives it. **Same colour**, **Apart** and
− work as for a picture. For both, shades joined, colours locked with **Lock**
and colours left out are held when **Colours** changes, and only what the
others cover is gathered anew (`core/heldInks.ts`); there cannot be fewer
than are held. Cleared, the model can take the colours again with
**Use the 3MF's colours**. All of it is by undo step; a project keeps the
paint and the palette, and one saved bare opens bare. The app's own drawing of
the file's colours shows only till they are read; after that the workspace
shows the paint alone.

**Colour spots and walls** colour a model part by part, with no picture at
all (`app/modelMarks.ts`). **Place colour spots** sets a spot with each click
on the model, in the colour in hand: choose a colour in the palette, click
the parts it goes on, choose the next. Held rather than clicked
(`src/paint/holdPress.ts`), the press opens the palette above it
(`ui/SpotPalette.tsx`): let go on a colour, the spot is set in it, and that
colour is in hand from then on; let go off the palette, nothing is set. It
works while picking pairs too, leaving the pair waiting. Escape stops. Each spot's swatch in
the list changes its colour, or keeps it to its part. **Draw a wall** takes a
few dots clicked along the line where two colours should meet and joins
them along the grooves, closed round as a ring; no colour spreads across a
wall. **Paint the parts at the spots** paints the part under each spot, as
the Part tool takes it, in its colour; a part holding spots of different
colours is split between them along its deepest groove, and with **Spread
over the rest** the colours then spread over the bare surface left, meeting
along the deep grooves and stopping at the walls. Running it again replaces
the last run, so long as nothing was painted since; one step of undo.

**A picture of the model** adds pairs of points, a spot on the picture and
the same spot on the model, picked in either order, one pair after another
till you stop. Each pair paints as a spot does, in the picture's colour at
the pair (or one chosen for it), and the picture, placed on the model
through the pairs, keeps each colour's spread to where the picture looks
like it. A picture put away leaves its pairs as
colour spots, in the colours they painted and kept to their parts if they
were (`pairsToSpots`). A double click on the model while picking pairs sets a colour
spot instead. Laying the picture straight onto the model along the view
(`projectOntoModel`, `core/pictureMapping.ts`) is set aside for now: its
code stays, with no button.

**Pick colours from the picture** transfers colour by part rather than by
projection, for a model whose parts are told apart more easily than the
picture can be lined up with it. A click on the picture picks the patch of
colour it lands in — the pixels of the same colour joined to it, edge to
edge, with the colours brought down as for laying — and shows it, the rest
of the picture dimmed (`core/pictureRegions.ts`). Its colour is taken in
hand, added to the palette or matched to it, and the Part tool armed (the
Fill tool, if it was in hand, stays): the part of the model under the
cursor is shown in that colour, and a click paints it, one step of undo.
Another patch, another part. Escape stops picking.

**Fill bare** gives every bare place the colour of the nearest painted
surface, near as measured across the surface — the back of a figure painted
from a picture of its front, the shirt's colour carried round behind the
shirt and the trousers' behind the trousers (`src/paint/spread.ts`). The colours
spread from every painted triangle at once across shared edges, nearest
first (Dijkstra's order over the triangles' middles), only through bare
surface, so the bare surface is split between the colours around it where
they meet halfway. A triangle painted in part gives its bare pieces the
colour covering most of it. With something marked, only the bare surface
within the marking is filled. A piece of the model painted nowhere stays
bare. Detail — a logo on the chest — is not carried round, only the broad
colours. 250,000 triangles fill in about 0.15 s; one step of undo.

**Clear all** takes every colour off the scan. **Export 3MF** saves the scan
with its colours, in the pose it is shown in, for a slicer that prints in
more than one colour.

The colours are shown only while the workspace is on screen. Each stroke,
fill, click of Paint marked, Remove colour or Clear all, and each colour of
the palette changed is one step of the undo history; no undo runs under a
stroke still being drawn. A project keeps the palette and the colours. They
start over when another scan is loaded or another version of this one is
put in place (an edited copy taken into use), since they are held by
triangle; a project whose scan file was changed outside the app opens with
its scan bare rather than with colours on the wrong triangles.

## Saving and undo

The history and a project hold a snapshot of the paint
(`TrianglePaint.snapshot`): a copy of the byte per whole triangle, and the
pieces of the cut ones shared, not copied — a triangle's pieces are replaced
whole on every change, never edited in place. A snapshot is taken as a
change ends (`commit` in `state/colorizeStore.ts`, called inside one
`historyAction` by `app/colorizeHistory.ts`) and is the history's value for
the workspace until the next, so the capture the history makes around every
step anywhere in the app costs nothing. On a 2-million-triangle scan a
snapshot takes about 8 ms and 2 MB. Each snapshot carries the mark of the
mesh it was painted on, its triangle count and a checksum of its corners, and
is put back on no other.

In a project the paint is the member `colours.bin` (`src/paint/paintFile.ts`): a
byte per whole triangle, then each cut triangle's pieces depth first, a byte
for a split or a label. It is put back once the scan is in place, and waits
for the workspace to read the scan's paint.

## Export

A slicer needs a closed mesh, and pieces of different sizes meet with a
corner of the small ones partway along an edge of the big one — across the
edge between two triangles, or inside one. `core/paintedMesh.ts` puts every
such corner into the piece whose edge it lies on and cuts that piece into
triangles that use it: a fan from the corner across, when the corners lie
along one side, or from the piece's middle. It is exact, since every corner's
weights are whole numbers of 1/4096 and every piece's edges lie on lines
where one weight holds still. The colours go out as the 3MF materials
extension's colour group, a colour on each painted triangle; bare triangles
take the object's colour, a neutral grey (`core/colour3mf.ts`). How a slicer
reads them is the slicer's: Bambu Studio takes them, as an online 3MF viewer
does; PrusaSlicer passes them over, reading only its own painting, whose
encoding is known from its AGPL source alone and so is not written here.

## How it works

Every triangle of the scan holds a colour label (0 bare, k the palette's
colour k − 1) or four children, made by cutting it at its edges' midpoints,
each again a label or four children (`src/paint/trianglePaint.ts`). A dab is a
ball on the surface: a piece with every corner inside it takes the colour, a
piece it misses is left alone, and a piece its edge crosses is cut in four —
until its longest edge is a twelfth of the brush's radius, or twelve cuts
deep — and those are decided by where their middles lie. Pieces left one
colour on all four sides are joined again. Triangles facing more than 120°
away from the surface under the brush, the far side of a thin wall, are left
alone. A grid of cells finds the triangles near a dab; on a 2-million-triangle
mesh a dab takes about 0.6 ms.

The fill joins pieces that share a stretch of edge. Inside a triangle every
piece's edges lie on lines where one barycentric weight holds still, at a
value the halving computes exactly, so pieces sharing a stretch put it on
the same line and are found together; across an edge, the stretches each
side holds are compared along the edge, read from its lower-numbered vertex.
A triangle not cut into pieces is taken whole, by a flag on a typed stack:
a fill across two million triangles takes about a quarter of a second, the
table of each triangle's neighbours built on the first fill included.

Parts are told apart by where the surface folds inward (`src/paint/seams.ts`).
Each edge between two triangles bends by the angle between their normals
over the distance between their middles, signed inward or outward; each
triangle takes its most inward edge — a groove bends across, not along —
and that is smoothed over a quarter of the groove radius set, so a scan's
noise averages out. A triangle bending inward by more than one over the
radius lies in a seam. Edges folding by more than 30° are creases, kept out
of the smoothing: an inward one is a boundary of its own, which is how a CAD
export's inside corner, two triangles to a face, parts. A part is the
triangles reached from the one pointed at without crossing a seam or an
inward crease, and then the seam's triangles on its side, climbing while the
bend rises: up to the groove's deepest line. A broad bump sitting on a
surface parts at its foot only if the foot folds tighter than the radius.
On a 2-million-triangle mesh the seams take about half a second to find,
when the tool is picked, and up to 0.7 s more for each new radius (the last
few are kept); a part then takes about 0.1 s. The part under the cursor is
found again only when the cursor leaves it.

The scan's own triangles are never cut: every other workspace measures them.
The painted pieces are a mesh of their own, drawn over the scan in its frame
with a polygon offset so they win the depth test, in chunks of 4,096 of the
scan's triangles so that a dab rebuilds only the chunks it touched
(`src/paint/paintScene.ts`). The pieces are places on their triangles, so an
alignment baked into the scan's vertices moves them with it.

Where a cut triangle meets a neighbour cut less finely, the pieces' corners
need not meet the neighbour's edge exactly; on screen the hairline that can
leave is drawn over the scan's own surface. The export closes it (see
Export).

## Layout

| Path | What it is |
|---|---|
| `plugin.ts` | the `ScanRulerPlugin` the app finds: the tab, Escape, the history, the project part, and the scan listeners |
| `app/useColorizePlugin.tsx` | the workspace's part in the app for one render: the paint, the brush, the marking, the panel |
| `app/colorizeHistory.ts` | the paint's part in the undo history |
| `app/projectSection.ts` | the paint's part of a project file |
| `app/exportColours.ts` | Export 3MF |
| `src/paint/trianglePaint.ts` | the colours by triangle and their pieces, the grid, the fill, snapshots — without a browser |
| `src/paint/paintFile.ts` | the paint as a project's member |
| `src/paint/seams.ts` | parts told apart by the grooves and creases between them |
| `core/imagePlate.ts`, `app/imagePlate.ts` | a flat part made from a picture |
| `core/pictureMapping.ts`, `app/pictureProjection.ts`, `ui/ProjectionGroup.tsx` | a picture laid onto the model: the view's plane, the fit by pairs, the depth buffer, the laying |
| `core/heldInks.ts` | another number of colours, those joined, locked or left out held |
| `core/fileColours.ts`, `core/importColours.ts`, `app/openColoured.ts` | the colours a coloured 3MF came in |
| `src/paint/spread.ts` | Fill bare: the bare surface given the nearest colour |
| `core/pictureRegions.ts` | a picture's patches of colour, for Pick colours from the picture |
| `core/paintedMesh.ts`, `core/colour3mf.ts` | the painted scan as a closed mesh, and as a 3MF |
| `src/paint/palette.ts` | the palette |
| `state/colorizeStore.ts` | the palette, the colour in hand, the tool, the paint |
| `src/paint/paintScene.ts` | the pieces drawn over the scan, and the brush |
| `ui/ColorizePanel.tsx`, `ui/colorize.css` | the panel |
| `words.ts`, `useT.ts`, `locales/` | the plugin's words, every key under `colorize.` |
| `tests/` | run with the app's `npm test` |
