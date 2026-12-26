<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Assemble

The **Assemble** workspace (beta, switched on in Settings) cuts a model into
pieces that fit on a printer, and makes the connectors that put them back
together: a peg on one piece and its hole in the other, a hole in each for a
dowel, or a flexible joint that is printed already joined. A model painted in Colourise is cut in its colours.

## The pieces

Opened on a model, the workspace takes it in as one piece: as Colourise
painted it, when it did, else bare. The **Pieces** list shows every piece;
click one there or on the model to cut it. **Draw apart** spreads the pieces
out from the middle of them all, to see each. **Export pieces (3MF)** saves
every piece as an object of one 3MF, laid out in a row along X, each triangle
in its colour; **STL** on a row saves that piece alone, where it sits in the
model. Pieces linked by flexible joints are saved together, each where it is,
as one object: laid apart they would no longer be linked. **Start again** takes the model in whole again, with the paint as it
is now — the list says when Colourise's paint has changed since.

**Scale** makes the model larger or smaller, every piece alike
(`core/scalePieces.ts`): by a percentage of its size as loaded, or by the size
it should have along X, Y or Z, the other two going along. It stays standing
where it stands, and the cut in hand stays in its place on it, while the sizes
of the connectors in hand stay as set. Joints and pegs made before scale with
the pieces, their gap and clearance too. The model in the other workspaces
keeps its size; taken in again, it is made as large as it was.

Each cut, each scaling, and taking the model in, is one step of the undo
history.

## Cutting

- **Flat** cuts the selected piece straight across, square to **X**, **Y** or
  **Z**, as a slicer's cut does. **Position** slides the plane through the
  piece, **From the middle** types where it stands, the two **Tilt** fields
  turn it off the axis, and a click on the piece puts the plane through that
  spot. The arrow shows its + side. A flat cut needs a closed model: no
  holes in its surface.
- **Ring** cuts along a ring clicked round the piece on its surface — an arm at
  the shoulder, a tail at its root — and nowhere else, where a flat cut would
  go through the whole model. The ring runs from click to click along the
  mesh's own edges by the shortest way over the surface, so no triangle is
  cut: each lies wholly on one side. A few points along the front are enough:
  from two on, a faint line shows how the ring closes round the back, and
  **Close it round**, or a click on the first point, takes it
  (`core/closeRound.ts`). That way does not cross the front of the limb, keeps
  level with what is drawn, and follows a groove where there is one. Both sides are closed with the same surface spanning
  the ring, triangulated in the plane that fits the ring best and lifted back
  onto the ring's own points, once facing each way, so the two pieces meet
  face to face. A ring that crosses itself, or leaves the surface, is
  refused by name. A ring cut without connectors needs no solid and works on
  an open model too.

## Connectors

Once the cut has a face — the plane crosses the piece, or the ring is
closed — connectors go on it. **Place connectors** puts one where the face is
clicked, and takes one away when it is clicked again; **One in each area**
puts one in the middle of every separate area of the face with room for it.
Connectors off the face, after the plane moves, are drawn red and left out.

- **Peg** grows a peg out of one piece (**Peg on**: the + side or the −) and
  makes its hole in the other, larger by the **Clearance** all round and
  deeper by it.
- **Dowel** makes the same hole in both pieces, half its length in each, and
  a dowel as a piece of its own to print — or a bought pin, or a magnet.

**Size** is across the peg or dowel, a square's side; **Depth** how far it
reaches into each piece. Round connectors go round in 48 steps; square ones
are turned the same way for every connector of a cut. After the cut, a
connector whose hole came out short of its full volume — it broke out
through the piece's surface — or whose peg's root stands out of its own
piece is named, to undo and make smaller, shorter, or move. On a ring cut
each connector is set on the cap itself, where the ring does not lie flat.

### The flexible joint

**Flexible** puts two linked rings across the cut, an upright one on the −
piece and a flat one on the + piece, for a print-in-place toy that wiggles. A
cut has one. It goes by itself where it fits best, low on the face and as
thick as leaves a wall round it, till **Place the joint** or **Ring
thickness** says otherwise; **Fit it for me** goes back to that.

**Turn** turns the joint about the cut's direction, up to 90° each way, to choose
which way it swings; a blue fan in the view shows it, as far as the **Bend** goes.
Turned more than 45° off the upright the rings are not filled down to the bed.
Rings may be set as thin as wanted; under 1.6 mm the panel advises against it,
and none fitted by itself is thinner.

The room it needs of the cut's face is drawn on it as a diamond, green where it
fits (`jointRoom`). Where it does not, the diamond and the rings are red, at
the place that comes nearest to having room, as thick as was set or as thin as
they are made, and each corner off the face is red. The rings are tried inside
the piece as well (`ringsInside`): on a bent arm they can stand out of it past a
face that has room. The panel gives the room needed, the room there is, and a
button that scales the model just large enough for both.

`core/flexJoint.ts` works it out from the thickness 2r and the **Gap** g.
Each ring's tube runs through the middle of the other's hole, so the rings'
radius is 2r + g and their middles stand that far apart. The flat ring is
round about the upright line through its own middle, which is the line the
joint swings about, so the swing never closes the gap in the rings. Each ring
is filled down to the bed — the upright one as a fin, the flat one as a leg
either side of it — which leaves only the bridge through the fin's hole
hanging, and both are kept inside the model's own shape. The room they need
is taken out of the piece opposite, the fin's swept through the **Bend**, and
the cut's two faces lean back by half the bend each.

Up is Z, so the model should lie as it will be printed. A cut that lies flat
gets the rings without the fin and legs, and wants supports. A joint whose
rings do not fit inside the piece, or that would cut a part of it loose, is
refused; so is a later cut through a joint already made, or one that would
hollow it out (`held` in `core/protocol.ts`).

**Cut goes at the joint's** start, middle or end says which piece the joint lies
in (`FlexSpan`): past the cut, half on each side, or before it. The cut and its
gap stay where they were drawn. The rings start out in the middle and the hinges
at the start. Rings moved past the cut have a longer fin; a hinge in the middle
has the line it swings about on the cut itself, its slot's sides standing in
pockets of the other piece. At the end it is the start's joint, made from the
other side.

The gap starts at 0.7 mm for rings and 0.4 mm for hinges (`usualGap`); one typed
in is kept for every style.

### The hinges

**Cone hinge** and **Pin hinge** are the joint's other styles
(`core/hinge.ts`): a tongue on the − piece in a slot of the + piece, held
about a level line by a cone from either side or by a pin through it. They
swing up and down where the rings swing from side to side; **Turn** turns them
as it does the rings. The tongue runs down to the bed, and out of the top only
where too little is left to close the slot over it: only the slot's width has to be bridged, by the pin and by the slot's top. Its nose falls
back above and below by the bend, so the slot's back is one flat wall. They go
in the middle of the face, where the lean of the cut faces opens them least.

All measures are shares of the **Thickness** and the **Gap** (`hingeShape`), so
the button that scales the model finds the size at which they fit. What holds
the hinge is kept as the rings are, for the cuts after it: the tongue's eye as
a ring, the cones or the pin as a rod (`JointRing.rod`).

## The colours

Colourise lends its paint through `offerPaint` (`src/app/surfacePaint.ts`):
the painted scan as a mesh, each triangle with its colour, made when asked
for. Each triangle goes into Manifold numbered by its place in its piece,
and comes out numbered so, cut or not, under an id reserved for the piece;
its colour is read back by that number. What a cut or a connector adds — the
cut face, a peg's wall, a hole's — takes **Cut faces**' colour: that of the
surface round it, spread from the nearest painted triangle across the edges,
or a colour of the palette.

## How the cuts are made

Flat cuts and connectors are made with [Manifold](https://github.com/elalish/manifold)
(Apache-2.0), in the mesh worker, as Mesh Tools' Boolean is: exact on
closed meshes, and a few seconds on a model of 650 000 triangles. The plugin
loads its own copy of the module, so it stands without any other plugin.

## Tests

`tests/assemble.test.ts` cuts a painted closed tube flat and along a ring:
both pieces closed, their volumes adding up, the paint carried; a peg and its
hole of the volumes they should have; dowels; a connector too deep named; the
face's outline and a place inside it; the pieces as one 3MF.
`tests/flexJoint.test.ts` cuts a bar with a flexible joint: air all round it,
at rest and swung as far as asked; caught whichever way it is pulled; flat on
the bed; a chain of joints; a slanted, a flat-lying and a ring cut; linked
pieces kept together in a file. `tests/hinge.test.ts` does the same for the two
hinges, in several sizes, gaps, bends and turns, and `tests/jointSpan.test.ts` for
every style with the cut at its start, middle and end.
