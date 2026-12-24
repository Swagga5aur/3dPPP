<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Rig

Put a simple skeleton in a model and pose it.

**Joints.** **Suggest joints** finds the limbs from the model's shape alone and
puts joints down the middle of each; it replaces the skeleton there was. Parts
that are thin and broad may be wings, and are shown to be told apart first. Or by
hand: a click on the model places a joint in the middle of the body under
it, joined to the joint in hand (orange). The first is the middle of the body
and stays still; the last of a limb is its tip. Dragging moves a joint,
at its own depth while that is inside the body.

**Both sides**, under Joints and Pose, does what is done to a joint to the one
opposite too. The plane between the sides is found from the model's shape, the
pairs from where the joints are, so it works on any skeleton that has them.

**Paint.** What is painted here, with the brush, part and fill tools Colourise
paints with (`src/paint/`), stays where it is whatever the joints do, or goes
with one joint and keeps its shape; **Soft edge** is how far round it the
surface goes over to moving. Each joint painted for has a label of its own in
the painted area, `owners` saying which. It is painted on the
scan's own triangles, so painting the model in other colours leaves it in place,
and kept in a project as `rig-fixed.bin`.

**Pose.** Dragging a joint brings its limb after it, as far up as the joint
where another limb leaves, or turns only the joint before it. The rings round the joint
in hand rotate the limb beyond it: the yellow one twists it along its length,
the others swing it. **Stiffness** is
the stretch a joint bends over.

The model is taken in as Colourise painted it. It goes out as a 3MF in its
colours, or to Assemble (`offerPaint`, `reshaped`).

| File | What it does |
|---|---|
| `core/skeleton.ts` | joints, a pose as each joint's turn, where a pose takes them, and a limb brought to a point (cyclic coordinate descent) |
| `core/body.ts` | the model as a body: its box filled with cells, and the air outside |
| `core/suggest.ts` | a skeleton from the shape: the ends of the limbs, the middle line of each, and joints along it |
| `core/mirror.ts` | the plane between the model's two sides, the joints that are a pair, and a change made to both |
| `core/wings.ts` | the parts that may be wings: what is thin and broad, its root, middle and tip |
| `core/bind.ts` | how far the surface is from each joint's bones, through the inside of the body: cells filled, distance spread from the bones, and what a limb lets go of |
| `core/skin.ts` | how much of each joint's turn a vertex takes, and the surface bent, by dual quaternions |
| `core/fixed.ts` | which vertices are painted, how far round them the surface is slowed, and the skin with them held |
| `core/clash.ts` | where a pose runs the surface into itself |
| `worker.ts` | the long passes, suggest, wings, bind and clash, in the mesh worker |
| `viewer/rigScene.ts` | the posed model and the skeleton drawn, clicks and drags |
| `app/` | the panel's and the viewport's actions, the undo history, the project file |

What it does not do: bones from a game file, painting both sides at once,
or parting surfaces grown together — a hand resting
on the belly stretches with it until it is cut free.
