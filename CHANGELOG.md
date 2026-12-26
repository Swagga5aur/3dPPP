<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Changelog

## Unreleased

- A coloured 3MF opens in its own colours, up to 64 of them, and Rig and
  Assemble have them too, whichever tool it is opened in. Colourise no longer
  asks first: change the colours there, or take them off with **Clear all**.
  **Use the 3MF's colours** puts them back.
- Assemble: a ring closes by itself. Click two or more points along the front
  of an arm or a leg; a faint line shows the way round the back, along the
  groove where there is one, and **Close it round** takes it.
- Assemble: a ring cuts where the surface has a tunnel or a hole past it, or
  where the part has grown onto the one beside it by a narrow bridge, as a leg
  does onto the hollow hem round it: the bridge is cut as well. It was refused
  as not going all the way round. The way round the back no longer slips through such a hole and back.
- Assemble: **Scale** makes the whole model larger or smaller, by a percentage
  or by the size it should have. The cut in hand stays where it is.
- Assemble: the room a flexible joint needs is drawn on the cut face, green
  where it fits and red where it does not, with its measures in the panel.
  Where it does not fit, a button scales the model just large enough.
- Assemble: a flexible joint with thin rings is made. With the usual gap, any
  ring thinner than about 3 was refused for want of room, however much there was.
  The rings may be as thin as wanted; the panel gives the suggested minimum.
- Assemble: **Turn** chooses which way a flexible joint swings, from side to
  side, up and down or between. A blue fan shows it.
- Assemble: a flexible joint comes in three styles. Beside the linked **Rings**
  there are two hinges, a tongue on one piece in a slot of the other: the **Cone
  hinge** holds it between two cones and needs less height, the **Pin
  hinge** by a pin right through it. Both swing up and down, reach down to the
  bed and need no supports on a cut that stands on it. Their gap starts at
  0.4 mm, that of the rings at 0.7 mm.
- Assemble: **Cut goes at the joint's** start, middle or end chooses which piece
  a flexible joint lies in, or half in each. The cut stays where it was drawn.
- Rig: **Suggest joints** finds the limbs from the model's shape and puts
  joints down the middle of each, the same on both sides where the model is.
  **Limbs** asks for more or fewer. A joint dragged keeps its depth in the body
  rather than going back to the middle of it.
- Rig: wings are found. Where parts of the model look like them, **Suggest
  joints** shows them in colour and asks what each is: a wing, which gets one
  limb from root to tip; a limb like any other; or neither.
- Rig: **Both sides**, under Joints and Pose. What is done to a joint — placed,
  moved, split, removed, made stiffer, turned — is done to the one opposite as
  well. Joints in the middle stay single and turn freely.
- Rig: a limb moves only what is about as near to it as it is thick. Turning a
  leg no longer pulls at a chin or a backpack that has no joints of its own.
- Rig: a **Paint** mode between Joints and Pose, for what the joints still get
  wrong, with Colourise's brush, part and fill tools. **Stays still** is moved
  by no joint; **Follows joint** goes with one joint and keeps its shape. Soft
  edge sets how far round it the surface goes over to moving. Undone, saved
  with the project, and kept when the model is painted in other colours.
- **Support me** in the strip at the bottom opens the ways to leave a tip. It
  never opens by itself.
- A new icon: an orange cube with C, F and D on its sides.
- The interface is orange where it was blue: keys, icons, links, and Assemble's
  cut plane and chosen piece.
- Rig: many joints are ready to pose in about half the time.

## 0.1.0 (2026-12-24)

First version of its own, made from ScanRuler 0.15.10. What was changed in
ScanRuler before that, Colourise, Rig and Assemble included, is in
[docs/scanruler-changelog.md](docs/scanruler-changelog.md).

- Opens on Colourise, with Rig and Assemble beside it, always on.
- The measuring workspaces are hidden; Reverse engineer, Mesh Tools, the agent
  connection, the support card and the sample scan are gone.
- Its own name, icon and About page, which names ScanRuler, the licence and
  where this version's source is.
- Builds itself for GitHub Pages.
- Projects saved in ScanRuler with these workspaces still open.
