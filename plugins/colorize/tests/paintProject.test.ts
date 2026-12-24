// SPDX-License-Identifier: AGPL-3.0-only
// The paint in a project file: written as a file of its own and read back
// as it was, pieces and all; refused when malformed; let go on another mesh.
import { beforeEach, describe, expect, it } from 'vitest'
import { decodePaint, encodePaint } from '../../../src/paint/paintFile'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { colorizeSection, type ColorizePart } from '../app/projectSection'
import { useColorize } from '../state/colorizeStore'
import { DEFAULT_PALETTE } from '../../../src/paint/palette'
import type { ProjectManifest } from '../../../src/core/project/manifest'

const square = () => new TrianglePaint(Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), Uint32Array.from([0, 1, 2, 0, 2, 3]))

/** Every piece of a paint, to compare two. */
function pieces(paint: TrianglePaint): string[] {
  const out: string[] = []
  for (let t = 0; t < paint.triangles; t++) paint.forEachPiece(t, (a, b, c, label) => out.push(`${t}:${a}|${b}|${c}:${label}`))
  return out
}

function painted(): TrianglePaint {
  const p = square()
  p.setTriangles([1], 7)
  p.paint({ centre: [0.6, 0.3, 0], radius: 0.25, normal: null, label: 2, finest: 0.02 })
  return p
}

beforeEach(() => useColorize.setState({ paint: null, saved: null, pending: null, palette: [...DEFAULT_PALETTE], active: 0 }))

describe('the paint file', () => {
  it('reads back what it wrote', () => {
    const p = painted()
    const snap = p.snapshot()
    const back = decodePaint(encodePaint(snap), snap.key)
    const q = square()
    expect(q.restore(back)).toBe(true)
    expect(pieces(q)).toEqual(pieces(p))
    expect(back.paintedCount).toBe(snap.paintedCount)
  })

  it('refuses a file cut short, or with bytes past its end', () => {
    const bytes = encodePaint(painted().snapshot())
    expect(() => decodePaint(bytes.subarray(0, bytes.length - 1), 'k')).toThrow()
    expect(() => decodePaint(Uint8Array.from([...bytes, 0]), 'k')).toThrow()
    expect(() => decodePaint(Uint8Array.from([1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0]), 'k')).toThrow()
  })
})

describe('the paint in a project', () => {
  /** Save the session's part, and the files it adds. */
  function save() {
    const members = new Map<string, Uint8Array>()
    const part = colorizeSection.collect({ sources: {} as never, scanSaved: true, addMember: (n, b) => members.set(n, b) })
    return { part, members }
  }
  const ctx = (members: Map<string, Uint8Array>) => ({ manifest: {} as ProjectManifest, members })

  it('keeps nothing while bare with the palette as it starts', () => {
    expect(save().part).toBeUndefined()
  })

  it('puts the paint and the palette back on the same scan', async () => {
    const p = painted()
    useColorize.getState().attach(p)
    useColorize.getState().commit()
    useColorize.getState().setColour(2, '#123456')
    const { part, members } = save()
    const json = JSON.parse(JSON.stringify(part)) as ColorizePart

    // Another session, whose scan is loaded before the part is put back.
    useColorize.setState({ paint: null, saved: null, palette: [...DEFAULT_PALETTE] })
    colorizeSection.prepare(json, ctx(members))()
    await colorizeSection.restore!(json, ctx(members))
    expect(useColorize.getState().palette[2]).toBe('#123456')
    const fresh = square()
    useColorize.getState().attach(fresh)
    expect(pieces(fresh)).toEqual(pieces(p))
    expect(colorizeSection.holdsWork!()).toBe(true)
  })

  it('lets paint made on other triangles go', async () => {
    useColorize.getState().attach(painted())
    useColorize.getState().commit()
    const { part, members } = save()
    useColorize.setState({ paint: null, saved: null })
    colorizeSection.prepare(part, ctx(members))()
    await colorizeSection.restore!(part!, ctx(members))
    const other = new TrianglePaint(Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), Uint32Array.from([0, 1, 3, 1, 2, 3]))
    useColorize.getState().attach(other)
    expect(other.painted).toBe(false)
    expect(useColorize.getState().saved).toBeNull()
  })

  it('refuses a part whose file is missing, and changes nothing', () => {
    useColorize.getState().attach(painted())
    useColorize.getState().commit()
    const { part } = save()
    expect(() => colorizeSection.prepare(part, ctx(new Map()))).toThrow()
    expect(() => colorizeSection.prepare({ palette: ['nope'] }, ctx(new Map()))).toThrow()
  })
})
