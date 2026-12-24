// SPDX-License-Identifier: AGPL-3.0-only
// The painted scan as an OBJ with a colour on each vertex — `v x y z r g b`,
// the widely read extension of the format — which PrusaSlicer, among
// others, turns into painted colours as it imports. An OBJ has no colour by
// triangle, so a vertex where colours meet is written once for each colour
// of the triangles round it: each triangle then wears its own colour
// exactly. The surface stays where it was, its edges along the colours
// open, as a slicer welds them again.
//
// i18n-ok-file: every string here is the OBJ format's own text, read by a
// program, never by a person.

import { rigidApplyToPoints, type Rigid } from '../../../src/core/deviation/rigid'
import { hexToRgb, type Hex } from '../../../src/paint/palette'
import type { PaintedMesh } from './paintedMesh'

const num = (x: number) => String(Math.round(x * 1e5) / 1e5)

/** An OBJ of the painted mesh: `palette` the colours labels name, `bare`
 *  the colour of a triangle with none, `transform` put on every vertex on
 *  the way out. With the file, how many triangles it holds. */
export function buildColourObj(
  mesh: PaintedMesh,
  palette: readonly Hex[],
  bare: Hex,
  transform: Rigid | null,
  title: string,
): { bytes: Uint8Array; triangles: number } {
  let xyz = mesh.positions
  if (transform) {
    xyz = new Float32Array(mesh.positions)
    rigidApplyToPoints(transform, xyz)
  }
  const rgb = (l: number) => {
    const [r, g, b] = hexToRgb(l > 0 && l <= palette.length ? palette[l - 1] : bare) ?? [0, 0, 0]
    return `${num(r / 255)} ${num(g / 255)} ${num(b / 255)}`
  }
  const lines: string[] = [`# ${title.replace(/[\r\n]+/g, ' ')}\n`, '# 3dPPP: a colour on each vertex\n']
  // Each vertex, once for each colour it is written in.
  const written = new Map<number, number>()
  const labels = palette.length + 1
  const vertexIn = (v: number, l: number): number => {
    const key = v * labels + l
    let id = written.get(key)
    if (id === undefined) {
      id = written.size + 1
      written.set(key, id)
      lines.push(`v ${num(xyz[v * 3])} ${num(xyz[v * 3 + 1])} ${num(xyz[v * 3 + 2])} ${rgb(l)}\n`)
    }
    return id
  }
  const faces: string[] = []
  const t = mesh.indices
  let triangles = 0
  for (let i = 0; i < t.length; i += 3) {
    if (t[i] === t[i + 1] || t[i + 1] === t[i + 2] || t[i] === t[i + 2]) continue
    const l = mesh.labels[i / 3]
    const lab = l > 0 && l <= palette.length ? l : 0
    faces.push(`f ${vertexIn(t[i], lab)} ${vertexIn(t[i + 1], lab)} ${vertexIn(t[i + 2], lab)}\n`)
    triangles++
  }
  const text = lines.join('') + faces.join('')
  return { bytes: new TextEncoder().encode(text), triangles }
}
