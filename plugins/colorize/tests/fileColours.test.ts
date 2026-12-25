// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest'
import { buildMeshFile } from '../../../src/core/exportMesh'
import { buildPainted3mf } from '../../../src/core/painted3mf'
import type { PluginHost } from '../../../src/plugins/api'
import { clearHistory, useHistory } from '../../../src/state/historyStore'
import { colorizeSection } from '../app/projectSection'
import { captureColorize, joinColour, removeColour } from '../app/colorizeHistory'
import { partPlateColour, setPlateColours, takePlateColour } from '../app/imagePlate'
import { readScanColours, takeFileColours } from '../app/openColoured'
import { fileColours, suggestColours } from '../core/fileColours'
import { matchColours } from '../core/importColours'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { useColorize } from '../state/colorizeStore'

/** Separate triangles in a row, each of the area asked. */
function row(areas: number[]) {
  const positions = new Float32Array(areas.flatMap((a, i) => [i * 10, 0, 0, i * 10 + 2, 0, 0, i * 10, a, 0]))
  return { positions, indices: Uint32Array.from({ length: areas.length * 3 }, (_, i) => i) }
}

// Two reds, a blue, a white, and one with no colour.
const RGB = [0xdc0000, 0xdc0000, 0xb40000, 0x0000dc, 0xffffff, -1]
const mesh = row([4, 4, 3, 2, 1, 1])

describe('the colours of a coloured file', () => {
  it('are told apart, the one covering most first, whatever the number of triangles', () => {
    const { positions, indices } = row([1, 1, 1, 9])
    const file = fileColours('f', Int32Array.from([0xff0000, 0xff0000, 0xff0000, 0x00ff00]), positions, indices)!
    expect(file.colours).toEqual(['#00ff00', '#ff0000'])
    expect([...file.of]).toEqual([1, 1, 1, 0])
    expect(fileColours('f', Int32Array.from([-1, -1, -1, -1]), positions, indices)).toBeNull()
  })

  it('are its own when as many are asked for, and brought down to fewer', () => {
    const file = fileColours('f', Int32Array.from(RGB), mesh.positions, mesh.indices)!
    expect(suggestColours(file, 4)).toEqual(['#dc0000', '#b40000', '#0000dc', '#ffffff'])
    const three = suggestColours(file, 3)
    expect(three.length).toBe(3)
    expect(three).toContain('#0000dc')
    expect(three).toContain('#ffffff')
  })

  it('are found on the scan renumbered as well as in the file’s own order', () => {
    const file = { ...mesh, colours: Int32Array.from(RGB) }
    expect([...matchColours(file, mesh.positions, mesh.indices).colours]).toEqual(RGB)
    const back = Uint32Array.from([5, 4, 3, 2, 1, 0].flatMap((t) => [t * 3, t * 3 + 1, t * 3 + 2]))
    const got = matchColours(file, mesh.positions, back)
    expect([...got.colours]).toEqual([...RGB].reverse())
    expect([got.found, got.coloured]).toEqual([5, 5])
  })
})

describe('a model painted in its file’s colours', () => {
  let paint: TrianglePaint
  const worn = () => {
    const { palette } = useColorize.getState()
    return RGB.map((_, t) => {
      const n = paint.node(t) as number
      return n ? palette[n - 1] : null
    })
  }
  beforeEach(() => {
    paint = new TrianglePaint(mesh.positions, mesh.indices)
    const file = fileColours('file:test', Int32Array.from(RGB), mesh.positions, mesh.indices)!
    useColorize.getState().attach(null)
    useColorize.getState().attach(paint)
    useColorize.setState({ platePicture: null, plate: null, fileColours: { ...file, found: 5, missed: 0 } })
  })

  it('can take them again once cleared', () => {
    takeFileColours()
    paint.clear()
    takeFileColours()
    expect(worn()).toEqual(['#dc0000', '#dc0000', '#b40000', '#0000dc', '#ffffff', null])
    expect(useColorize.getState().palette.length).toBe(4)
  })

  it('is painted in as many colours as asked, and back in all of them', () => {
    takeFileColours()
    setPlateColours(3)
    expect(useColorize.getState().palette.length).toBe(3)
    expect(worn()[0]).toBe(worn()[2])
    expect(worn()[5]).toBeNull()
    // More than the file has is all it has.
    setPlateColours(9)
    expect(useColorize.getState().plate!.count).toBe(4)
    expect(worn()).toEqual(['#dc0000', '#dc0000', '#b40000', '#0000dc', '#ffffff', null])
  })

  it('keeps what was painted by hand as the number of colours changes', () => {
    takeFileColours()
    useColorize.getState().addColour()
    const own = useColorize.getState().palette[4]
    paint.setNode(4, 5)
    paint.setNode(5, 5)
    paint.setNode(0, [5, 1, 1, 1])
    setPlateColours(2)
    const { palette } = useColorize.getState()
    expect(palette.length).toBe(3)
    expect(palette[2]).toBe(own)
    expect(worn().slice(4)).toEqual([own, own])
    expect((paint.node(0) as number[])[0]).toBe(3)
  })

  it('has its shades joined, parted, left out and taken again', () => {
    takeFileColours()
    joinColour(1, 0)
    expect(worn().slice(0, 3)).toEqual(['#dc0000', '#dc0000', '#dc0000'])
    partPlateColour(0)
    expect(worn().slice(0, 3)).toEqual(['#dc0000', '#dc0000', '#b40000'])
    const blue = useColorize.getState().palette.indexOf('#0000dc')
    const found = useColorize.getState().plate!.of.indexOf(blue)
    removeColour(blue)
    expect(worn()[3]).toBeNull()
    takePlateColour(found)
    expect(worn()).toEqual(['#dc0000', '#dc0000', '#b40000', '#0000dc', '#ffffff', null])
  })

  it('goes back with an undo', () => {
    takeFileColours()
    const before = captureColorize()
    setPlateColours(2)
    useColorize.getState().restore(before.paint, before.palette, before.plate)
    expect(worn()).toEqual(['#dc0000', '#dc0000', '#b40000', '#0000dc', '#ffffff', null])
    expect(useColorize.getState().plate!.count).toBe(4)
  })

  it('lets them go with the scan', () => {
    useColorize.getState().attach(null)
    expect(useColorize.getState().fileColours).toBeNull()
    expect(useColorize.getState().fileTake).toBe(true)
  })
})

describe('the file of the scan', () => {
  const coloured = (count = 4) => {
    const many = row(Array.from({ length: count }, (_, i) => count - i))
    const colours = Array.from({ length: count }, (_, i) => '#' + (0x102030 + i * 0x010305).toString(16))
    const labels = Uint8Array.from({ length: count }, (_, i) => i + 1)
    const { bytes } = buildPainted3mf([{ name: 'a', mesh: { ...many, labels }, offset: [0, 0, 0] }], colours, '#8b9099', null, 'a')
    const paint = new TrianglePaint(many.positions, many.indices)
    useColorize.getState().attach(null)
    useColorize.getState().attach(paint)
    return { paint, file: host('a.3mf', new Blob([bytes as BlobPart])), colours }
  }

  it('gives the model its colours as it opens, as no step of the history', async () => {
    clearHistory()
    const { paint, file, colours } = coloured()
    await readScanColours(file, paint)
    expect(useColorize.getState().palette).toEqual(colours)
    expect([0, 1, 2, 3].map((t) => paint.node(t))).toEqual([1, 2, 3, 4])
    expect(useColorize.getState().saved).not.toBeNull()
    expect(useHistory.getState().past).toEqual([])
    // Nothing done yet that opening another model would lose.
    expect(colorizeSection.holdsWork!()).toBe(false)
    useColorize.getState().setColour(0, '#123456')
    expect(colorizeSection.holdsWork!()).toBe(true)
  })

  it('gives as many as a model is painted in when it has more', async () => {
    const { paint, file } = coloured(80)
    await readScanColours(file, paint)
    expect(useColorize.getState().palette.length).toBe(64)
    expect(paint.painted).toBe(true)
  })

  it('leaves a model bare that was saved bare, and one painted as it is', async () => {
    const bare = coloured()
    await colorizeSection.restore!({ palette: ['#ff0000'] }, {} as never)
    await readScanColours(bare.file, bare.paint)
    expect(bare.paint.painted).toBe(false)
    expect(useColorize.getState().fileColours).not.toBeNull()
    const own = coloured()
    own.paint.setNode(0, 3)
    await readScanColours(own.file, own.paint)
    expect([0, 1].map((t) => own.paint.node(t))).toEqual([3, 0])
  })

  const host = (name: string, file: Blob) => ({ sources: { current: { scan: { name, file }, reference: null, image: null } } }) as unknown as PluginHost
  it('gives nothing when it is no 3MF, or one with no colours', async () => {
    const paint = new TrianglePaint(mesh.positions, mesh.indices)
    useColorize.getState().attach(null)
    useColorize.getState().attach(paint)
    await readScanColours(host('a.stl', new Blob(['x'])), paint)
    const plain = buildMeshFile('3mf', [{ name: 'a', positions: mesh.positions, indices: mesh.indices }], null, 'a')!
    await readScanColours(host('a.3mf', new Blob([plain.bytes as BlobPart])), paint)
    expect(useColorize.getState().fileColours).toBeNull()
    expect(paint.painted).toBe(false)
  })
})
