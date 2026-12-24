// SPDX-License-Identifier: AGPL-3.0-only
// Painted meshes as one 3MF: an object each, in millimetres, where it is put
// on the plate — Assemble's pieces laid out apart, Rig's one posed model —
// each triangle in the colour painted on it, from one colour group of the
// materials extension, the standard way a 3MF says a triangle's colour. An
// unpainted one is written plain.
//
// i18n-ok-file: every string here is the 3MF format's own XML, read by a
// program, never by a person.

import { zipSync } from 'fflate'
import { escapeXml } from './export3mf'
import { rigidApplyToPoints, type Rigid } from './deviation/rigid'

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

/** `#rrggbb` as the format writes it. */
const upper = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : '#8B9099')

export interface PaintedPart {
  name: string
  /** Its triangles' colours: 0 bare, k the palette's k-th; null for none. */
  mesh: { positions: Float32Array; indices: Uint32Array; labels: Uint8Array | null }
  /** Where the piece is moved to on the way out — apart from the others. */
  offset: [number, number, number]
}

/** A 3MF of the parts: `palette` the colours labels name, `bare` the colour
 *  of a triangle with none, `transform` put on every vertex before the
 *  offsets. With the file, how many triangles it holds. */
export function buildPainted3mf(
  pieces: readonly PaintedPart[],
  palette: readonly string[] | null,
  bare: string,
  transform: Rigid | null,
  title: string,
): { bytes: Uint8Array; triangles: number } {
  const painted = palette !== null && pieces.some((p) => p.mesh.labels)
  // The group holds bare first, then only the colours used.
  const entry = new Uint32Array((palette?.length ?? 0) + 1)
  const colours: string[] = [bare]
  if (painted && palette) {
    const used = new Uint8Array(palette.length + 1)
    for (const p of pieces) if (p.mesh.labels) for (const l of p.mesh.labels) if (l > 0 && l <= palette.length) used[l] = 1
    for (let l = 1; l <= palette.length; l++) if (used[l]) entry[l] = colours.push(palette[l - 1]) - 1
  }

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
  push(`<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}"${painted ? ` xmlns:m="${MATERIAL_NS}"` : ''}>\n`)
  push(`<metadata name="Title">${escapeXml(title)}</metadata>\n`)
  push('<metadata name="Application">3dPPP</metadata>\n')
  push('<resources>\n')
  if (painted) {
    push('<m:colorgroup id="1">\n')
    for (const c of colours) push(`<m:color color="${upper(c)}"/>\n`)
    push('</m:colorgroup>\n')
  }
  let triangles = 0
  pieces.forEach((piece, k) => {
    const id = k + 2
    let xyz = piece.mesh.positions
    if (transform) {
      xyz = new Float32Array(xyz)
      rigidApplyToPoints(transform, xyz)
    }
    const [ox, oy, oz] = piece.offset
    push(`<object id="${id}" type="model" name="${escapeXml(piece.name)}"${painted ? ' pid="1" pindex="0"' : ''}>\n<mesh>\n<vertices>\n`)
    for (let i = 0; i < xyz.length; i += 3) push(`<vertex x="${num(xyz[i] + ox)}" y="${num(xyz[i + 1] + oy)}" z="${num(xyz[i + 2] + oz)}"/>\n`)
    push('</vertices>\n<triangles>\n')
    const t = piece.mesh.indices
    const labels = piece.mesh.labels
    for (let i = 0; i < t.length; i += 3) {
      // The format allows no triangle with a corner twice.
      if (t[i] === t[i + 1] || t[i + 1] === t[i + 2] || t[i] === t[i + 2]) continue
      triangles++
      const l = labels ? labels[i / 3] : 0
      push(
        painted && palette && l > 0 && l <= palette.length
          ? `<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}" pid="1" p1="${entry[l]}"/>\n`
          : `<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>\n`,
      )
    }
    push('</triangles>\n</mesh>\n</object>\n')
  })
  push('</resources>\n<build>\n')
  pieces.forEach((_, k) => push(`<item objectid="${k + 2}"/>\n`))
  push('</build>\n</model>\n')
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
