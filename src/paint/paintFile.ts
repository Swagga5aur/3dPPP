// SPDX-License-Identifier: AGPL-3.0-only
// The paint as a file of its own in a project's archive: a byte a triangle
// for the label of each one whole, then each triangle cut into pieces with
// its pieces written out.
//
//   'SRC1'                     4 bytes
//   triangles                  uint32, little-endian
//   labels                     a byte per triangle; 0 for one cut into pieces
//   cut                        uint32: how many triangles are cut into pieces
//   for each, in rising order:
//     triangle                 uint32
//     its quarters, depth first: 0 and a label for a piece, or 1 and the
//     four quarters of a piece halved again (corners a, b, c, then middle)
//
// A whole triangle is a byte however it was painted, so a scan painted with
// the fill and a handful of strokes stays near its triangle count in size.

import { invalid } from '../core/project/validation'
import { MAX_DEPTH, type PaintNode, type PaintSnapshot } from './trianglePaint'

const MAGIC = [0x53, 0x52, 0x43, 0x31] // 'SRC1'

export function encodePaint(snapshot: PaintSnapshot): Uint8Array {
  const tris = [...snapshot.pieces.keys()].sort((a, b) => a - b)
  const trees: number[] = []
  const write = (node: PaintNode) => {
    if (typeof node === 'number') trees.push(0, node)
    else {
      trees.push(1)
      node.forEach(write)
    }
  }
  const n = snapshot.flat.length
  const size = 4 + 4 + n + 4 + tris.length * 4
  const head = new Uint8Array(size)
  const view = new DataView(head.buffer)
  head.set(MAGIC, 0)
  view.setUint32(4, n, true)
  // A whole triangle's byte is its label; the paint keeps 0 for one cut into
  // pieces already.
  head.set(snapshot.flat, 8)
  view.setUint32(8 + n, tris.length, true)
  const pieceBytes: number[][] = []
  let offset = 12 + n
  for (const t of tris) {
    view.setUint32(offset, t, true)
    offset += 4
    trees.length = 0
    write(snapshot.pieces.get(t)!)
    pieceBytes.push(trees.slice())
  }
  // The triangle numbers above and their trees below are read in the same
  // order; written apart, the numbers stay aligned.
  const tail = pieceBytes.reduce((s, b) => s + b.length, 0)
  const out = new Uint8Array(size + tail)
  out.set(head, 0)
  let at = size
  for (const b of pieceBytes) {
    out.set(b, at)
    at += b.length
  }
  return out
}

/** Read the paint back — for the mesh `key` names — or throw on anything
 *  malformed, naming `where` in the project it stood. */
export function decodePaint(bytes: Uint8Array, key: string, where = 'colorize.paint'): PaintSnapshot {
  const bad = (): never => invalid(where)
  if (bytes.length < 12 || MAGIC.some((b, i) => bytes[i] !== b)) bad()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = view.getUint32(4, true)
  if (bytes.length < 12 + n) bad()
  const flat = bytes.slice(8, 8 + n)
  const count = view.getUint32(8 + n, true)
  let offset = 12 + n
  if (bytes.length < offset + count * 4) bad()
  const tris: number[] = []
  for (let i = 0; i < count; i++) {
    const t = view.getUint32(offset, true)
    if (t >= n || (i > 0 && t <= tris[i - 1])) bad()
    tris.push(t)
    offset += 4
  }
  const read = (depth: number): PaintNode => {
    if (offset >= bytes.length) bad()
    const kind = bytes[offset++]
    if (kind === 0) {
      if (offset >= bytes.length) bad()
      return bytes[offset++]
    }
    if (kind !== 1 || depth >= MAX_DEPTH) bad()
    return [read(depth + 1), read(depth + 1), read(depth + 1), read(depth + 1)]
  }
  const pieces = new Map<number, PaintNode[]>()
  for (const t of tris) {
    const node = read(0)
    if (typeof node === 'number') bad()
    if (flat[t] !== 0) bad()
    pieces.set(t, node as PaintNode[])
  }
  if (offset !== bytes.length) bad()
  let paintedCount = 0
  const painted = (node: PaintNode): boolean => (typeof node === 'number' ? node > 0 : node.some(painted))
  for (let t = 0; t < n; t++) {
    const node = pieces.get(t)
    if (node ? painted(node) : flat[t] > 0) paintedCount++
  }
  return { key, flat, pieces, paintedCount }
}
