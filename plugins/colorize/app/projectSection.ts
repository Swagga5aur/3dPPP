// SPDX-License-Identifier: AGPL-3.0-only
// The Colourise workspace's part of a project file, under the key `colorize`:
// the palette, and the paint in a file of its own beside the scan
// (core/paintFile.ts), with the mark of the mesh it was painted on. Absent in
// projects saved before the workspace existed, or with nothing painted and
// the palette as it starts.
//
// The paint is put back once the scan is in place: the workspace reads the
// scan's paint when it is next opened, and the colours wait for it there
// (see attach in state/colorizeStore.ts). Paint made on another mesh — the
// project's scan replaced by another version of it outside the app — is let
// go rather than put on triangles it was not painted on.

import type { ProjectSection } from '../../../src/app/projectSections'
import { array, fields, invalid, object } from '../../../src/core/project/validation'
import { decodePaint, encodePaint } from '../../../src/paint/paintFile'
import { DEFAULT_PALETTE, hexToRgb, MAX_COLOURS, type Hex } from '../../../src/paint/palette'
import type { PaintSnapshot } from '../../../src/paint/trianglePaint'
import { useColorize } from '../state/colorizeStore'
import { MessageError } from '../../../src/i18n'
import { msg } from '../words'

const PAINT_MEMBER = 'colours.bin'

export interface ColorizePart {
  palette: Hex[]
  /** The paint's member and the mesh it was painted on. Absent: bare. */
  paint?: { member: string; mesh: string }
}

/** Snapshots already turned into bytes, so that a save, and the check of
 *  whether the session changed, give the same member for the same paint. */
const encoded = new WeakMap<PaintSnapshot, Uint8Array>()
/** Paint read from a file, kept from its check until it is put in place. */
const decoded = new WeakMap<ColorizePart, PaintSnapshot>()

const samePalette = (a: readonly Hex[], b: readonly Hex[]) => a.length === b.length && a.every((h, i) => h === b[i])

function validate(raw: unknown): ColorizePart {
  const x = object(raw, 'colorize')
  const palette = array(x.palette, 'colorize.palette')
  if (palette.length < 1 || palette.length > MAX_COLOURS) invalid('colorize.palette')
  for (const h of palette) if (typeof h !== 'string' || !hexToRgb(h)) invalid('colorize.palette')
  if (x.paint !== undefined) fields(object(x.paint, 'colorize.paint'), 'member mesh', 'string', 'colorize.paint') // i18n-ok: the file's own field names
  return raw as ColorizePart
}

/** The paint that would be lost with the scan: none while the model wears
 *  its file's colours as it was opened. */
function work(): PaintSnapshot | null {
  const { saved, palette, asOpened } = useColorize.getState()
  return asOpened && asOpened.paint === saved && asOpened.palette === palette ? null : saved
}

export const colorizeSection: ProjectSection<ColorizePart> = {
  key: 'colorize',
  collect({ addMember }) {
    const { saved, palette } = useColorize.getState()
    if (!saved && samePalette(palette, DEFAULT_PALETTE)) return undefined
    const part: ColorizePart = { palette: [...palette] }
    if (saved) {
      let bytes = encoded.get(saved)
      if (!bytes) encoded.set(saved, (bytes = encodePaint(saved)))
      addMember(PAINT_MEMBER, bytes)
      part.paint = { member: PAINT_MEMBER, mesh: saved.key }
    }
    return part
  },
  members: (part) => (part.paint ? [part.paint.member] : []),
  prepare(value, { members }) {
    // A project with nothing painted — a new one, too — leaves the scan bare
    // and the palette as it starts, even when it keeps the scan on screen.
    if (value === undefined) {
      return () => {
        useColorize.setState({ active: 0 })
        useColorize.getState().restore(null, DEFAULT_PALETTE)
      }
    }
    const part = validate(value)
    if (part.paint) {
      const bytes = members.get(part.paint.member)
      if (!bytes) throw new MessageError(msg('project.missing', { member: part.paint.member }))
      decoded.set(part, decodePaint(bytes, part.paint.mesh))
    }
    return () => useColorize.setState({ palette: part.palette.map((h) => h.toLowerCase()), plate: null, active: 0 })
  },
  async restore(part) {
    // Saved bare, it opens bare, whatever colours the scan's file has.
    useColorize.setState({ fileTake: false })
    useColorize.getState().restore(decoded.get(part) ?? null)
  },
  hasContent: (part) => part.paint !== undefined,
  holdsWork: () => work() !== null,
  holds: () => ({ paintedTriangles: work()?.paintedCount ?? 0 }),
  // The colours are by triangle, and a scale moves the triangles without
  // changing them: the paint scales with the scan.
  scaleHolds: () => [],
  watch(changed) {
    return useColorize.subscribe((s, prev) => {
      if (s.saved !== prev.saved || s.palette !== prev.palette) changed()
    })
  },
}
