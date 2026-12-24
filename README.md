<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# 3dPPP

Get a figure ready to print, in your browser: **colour it, pose it, cut it into
parts**. Files stay on your computer.

| Workspace | What it does |
|---|---|
| **Colourise** | Paint a model, keep and tidy the colours of a coloured 3MF, take colours from a picture, or make a flat part from a picture |
| **Rig** | Have a simple skeleton suggested, or click one into the model, and pose it; the colours stay in place |
| **Assemble** | Cut it into parts with pegs, holes, dowels or print-in-place flexible links |

Each saves a coloured 3MF for your slicer. Models open as STL, PLY, OBJ, 3MF,
GLB or STEP. Models ripped from games as `.dae` or `.obj` with textures can be
turned into a coloured 3MF with
[grip2print](https://github.com/Swagga5aur/grip2print) first.

## Run it

Needs [Node](https://nodejs.org) 22 or newer.

```
npm ci
npm run dev
```

`npm test` runs the tests, `npm run check` the project's own checks and
`npm run build` makes the website in `dist/`. A push to the `main` branch
builds it and puts it on GitHub Pages (`.github/workflows/pages.yml`).

## Based on ScanRuler

3dPPP is a changed version of
[ScanRuler by CNC Kitchen](https://github.com/CNCKitchen/scanruler)
(© 2026 Stefan Hermann), a tool for measuring 3D scans, taken from version
0.15.10 in December 2026. Its file loading, 3D view, undo and saving are what
this app stands on. Colourise, Rig and Assemble were added or extended; the
measuring workspaces are hidden, and Reverse engineer, Mesh Tools and the agent
connection left out. See [CHANGELOG.md](CHANGELOG.md).

This is not an official ScanRuler version, and CNC Kitchen gives no support for
it. The ScanRuler and CNC Kitchen names and logos are theirs.

Made by Lasse Brams Vinther ([Swagga5aur](https://github.com/Swagga5aur)), with
code written by [Claude](https://claude.ai), Anthropic's AI model.

## Licence

[AGPL-3.0-only](LICENSE), as ScanRuler is. Use it, change it and pass it on; if
you put a changed version online, its source has to be available under the same
terms.
