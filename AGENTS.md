# AGENTS.md

3dPPP is a changed version of ScanRuler (see README.md): React 19, Vite 6,
TypeScript, Three.js, zustand; heavy work in module Web Workers.

- The app is the three plugins in `plugins/`; `src/` is ScanRuler's core. Nothing
  outside `plugins/` imports from it, and plugins do not import one another (see
  plugins/README.md). The painting tools both Colourise and Rig use are in
  `src/paint/`.
- Text on screen is an entry in the `en` and `de` locales, both in the same
  change. No `mm` written into UI text: lengths go through `src/core/units.ts`.
- Numerical code goes in a `core/` folder, with no DOM or Three.js scene objects.
- New files start with `// SPDX-License-Identifier: AGPL-3.0-only`. Keep existing
  copyright lines. Only permissively licensed dependencies; no GPL code copied.
- The ScanRuler and CNC Kitchen names are used only to say what this is based on.
- User-visible changes go in CHANGELOG.md.

Before handing work back: `npm run check`, `npm test`, `npm run build`.
