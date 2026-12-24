// SPDX-License-Identifier: AGPL-3.0-only
// The painted scan as a 3MF: one object in millimetres, its triangles each
// with the colour painted on it, from a colour group of the materials
// extension — the standard way a 3MF says a triangle's colour, which a
// reader without the extension passes over. Bare triangles take the
// object's own colour, the first of the group.
//
// The app's 3MF writer (src/core/export3mf.ts) gives each vertex a colour,
// as a textured scan has them; paint is by triangle, two colours meeting
// along an edge whose vertices both sides share, so this writes its own.
//
// i18n-ok-file: every string here is the 3MF format's own XML, read by a
// program, never by a person.

import { zipSync } from 'fflate'
import { escapeXml } from '../../../src/core/export3mf'
import { rigidApplyToPoints, type Rigid } from '../../../src/core/deviation/rigid'
import { hexToRgb, type Hex } from '../../../src/paint/palette'
import type { PaintedMesh } from './paintedMesh'

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
  '</Types>\n'
const MODEL_PATH = '3D/3dmodel.model'
const RELS =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  `<Relationship Target="/${MODEL_PATH}" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>` +
  '</Relationships>\n'
const CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
const MATERIAL_NS = 'http://schemas.microsoft.com/3dmanufacturing/material/2015/02'

const num = (x: number) => String(Math.round(x * 1e5) / 1e5)

const upper = (hex: Hex) => {
  const [r, g, b] = hexToRgb(hex) ?? [0, 0, 0]
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase()
}

/** A 3MF of the painted mesh: `palette` the colours labels name, `bare` the
 *  colour of a triangle with none, `transform` put on every vertex on the
 *  way out. With the file, how many triangles it holds. */
export function buildColour3mf(
  mesh: PaintedMesh,
  palette: readonly Hex[],
  bare: Hex,
  transform: Rigid | null,
  name: string,
  title: string,
): { bytes: Uint8Array; triangles: number } {
  let xyz = mesh.positions
  if (transform) {
    xyz = new Float32Array(mesh.positions)
    rigidApplyToPoints(transform, xyz)
  }
  // The group holds bare first, then only the colours used.
  const entry = new Uint32Array(palette.length + 1)
  const colours: Hex[] = [bare]
  const used = new Uint8Array(palette.length + 1)
  for (const l of mesh.labels) if (l > 0 && l <= palette.length) used[l] = 1
  for (let l = 1; l <= palette.length; l++) if (used[l]) entry[l] = colours.push(palette[l - 1]) - 1

  const encoder = new TextEncoder()
  const done: Uint8Array[] = []
  let lines: string[] = []
  const push = (text: string) => {
    lines.push(text)
    if (lines.length >= 65536) {
      done.push(encoder.encode(lines.join('')))
      lines = []
    }
  }
  push('<?xml version="1.0" encoding="UTF-8"?>\n')
  push(`<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}" xmlns:m="${MATERIAL_NS}">\n`)
  push(`<metadata name="Title">${escapeXml(title)}</metadata>\n`)
  push('<metadata name="Application">3dPPP</metadata>\n')
  push('<resources>\n<m:colorgroup id="1">\n')
  for (const c of colours) push(`<m:color color="${upper(c)}"/>\n`)
  push('</m:colorgroup>\n')
  push(`<object id="2" type="model" name="${escapeXml(name)}" pid="1" pindex="0">\n<mesh>\n<vertices>\n`)
  for (let i = 0; i < xyz.length; i += 3) push(`<vertex x="${num(xyz[i])}" y="${num(xyz[i + 1])}" z="${num(xyz[i + 2])}"/>\n`)
  push('</vertices>\n<triangles>\n')
  const t = mesh.indices
  let triangles = 0
  for (let i = 0; i < t.length; i += 3) {
    // The format allows no triangle with a corner twice.
    if (t[i] === t[i + 1] || t[i + 1] === t[i + 2] || t[i] === t[i + 2]) continue
    triangles++
    const l = mesh.labels[i / 3]
    push(
      l > 0 && l <= palette.length
        ? `<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}" pid="1" p1="${entry[l]}"/>\n`
        : `<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>\n`,
    )
  }
  push('</triangles>\n</mesh>\n</object>\n</resources>\n<build>\n<item objectid="2"/>\n</build>\n</model>\n')
  done.push(encoder.encode(lines.join('')))
  const model = new Uint8Array(done.reduce((n, d) => n + d.length, 0))
  let at = 0
  for (const d of done) {
    model.set(d, at)
    at += d.length
  }
  const bytes = zipSync({
    '[Content_Types].xml': encoder.encode(CONTENT_TYPES),
    '_rels/.rels': encoder.encode(RELS),
    [MODEL_PATH]: [model, { level: 1 }],
  })
  return { bytes, triangles }
}
