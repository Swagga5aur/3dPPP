// SPDX-License-Identifier: AGPL-3.0-only
// Picture onto the model, as the panel drives it: the pairs picked, and the
// picture's colours put in the palette.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  cancelPair,
  closeProjectionPicture,
  completePairs,
  forgetModel,
  mergeColours,
  pairColours,
  paletteFromPicture,
  colourGroups,
  pickModel,
  pickPicture,
  pixelsOf,
  removePair,
  setPairColour,
  sheetsNow,
  showSheet,
  startPair,
} from '../app/pictureProjection'
import { useColorize } from '../state/colorizeStore'
import { MAX_COLOURS } from '../../../src/paint/palette'

describe('the pairs picked', () => {
  beforeEach(() => useColorize.setState({ projPairs: [], projStep: null }))

  it('takes the picture’s spot, then the model’s', () => {
    startPair()
    expect(useColorize.getState().projStep).toBe('either')
    pickPicture(0.25, 0.5)
    expect(useColorize.getState().projStep).toBe('model')
    pickPicture(0.75, 0.75)
    expect(useColorize.getState().projPairs[0].picture).toEqual([0.25, 0.5])
    pickModel([1, 2, 3])
    // The next pair begins at once.
    expect(useColorize.getState().projStep).toBe('either')
    expect(useColorize.getState().projPairs).toHaveLength(2)
    expect(completePairs(useColorize.getState().projPairs)).toEqual([{ picture: [0.25, 0.5], model: [1, 2, 3] }])
  })

  it('takes the model’s spot first just as well', () => {
    startPair()
    pickModel([1, 2, 3])
    expect(useColorize.getState().projStep).toBe('picture')
    pickModel([4, 5, 6])
    expect(useColorize.getState().projPairs[0].model).toEqual([1, 2, 3])
    pickPicture(0.25, 0.5)
    expect(useColorize.getState().projStep).toBe('either')
    expect(completePairs(useColorize.getState().projPairs)).toEqual([{ picture: [0.25, 0.5], model: [1, 2, 3] }])
  })

  it('goes on pair after pair till stopped, a half-picked one dropped', () => {
    startPair()
    for (let i = 0; i < 10; i++) {
      if (i % 2) pickModel([i, 0, 0])
      else pickPicture(i / 10, 0.5)
      if (i % 2) pickPicture(i / 10, 0.5)
      else pickModel([i, 0, 0])
    }
    pickPicture(0.9, 0.9)
    expect(completePairs(useColorize.getState().projPairs)).toHaveLength(10)
    removePair(0)
    expect(useColorize.getState().projStep).toBe('model')
    cancelPair()
    expect(useColorize.getState().projStep).toBeNull()
    expect(useColorize.getState().projPairs).toHaveLength(9)
    expect(completePairs(useColorize.getState().projPairs)).toHaveLength(9)
  })

  it('drops a pair left half picked', () => {
    startPair()
    pickPicture(0.1, 0.1)
    pickModel([0, 0, 0])
    pickPicture(0.9, 0.9)
    cancelPair()
    expect(useColorize.getState().projPairs).toHaveLength(1)
    startPair()
    startPair()
    expect(useColorize.getState().projPairs).toHaveLength(2)
    removePair(0)
    expect(useColorize.getState().projPairs).toEqual([{ picture: null, model: null }])
  })
})

describe('each pair’s colour', () => {
  // Red on the left half, blue on the right.
  const rgba = new Uint8Array(8 * 8 * 4)
  for (let p = 0; p < 64; p++) rgba.set(p % 8 < 4 ? [220, 20, 20, 255] : [20, 20, 220, 255], p * 4)
  const picture = { name: 'two.png', url: 'blob:two', rgba, cols: 8, rows: 8 }
  beforeEach(() => {
    const sheet = { picture, pairs: [], groups: null, view: null }
    useColorize.setState({
      projSheets: [sheet],
      projSheet: 0,
      projPicture: picture,
      projPairs: [
        { picture: [0.2, 0.5], model: [0, 0, 0] },
        { picture: [0.8, 0.5], model: [1, 0, 0] },
      ],
      projGroups: null,
      projColours: 2,
      projUsePalette: false,
      projStep: null,
    })
  })

  const near = (hex: string | null, rgb: number[]) => {
    const got = [1, 3, 5].map((k) => parseInt(hex!.slice(k, k + 2), 16))
    return got.every((c, k) => Math.abs(c - rgb[k]) < 40)
  }

  it('reads each off the picture until one is chosen by hand, and goes back to reading', () => {
    let got = pairColours()
    expect(got.map((c) => c.chosen)).toEqual([false, false])
    expect(near(got[0].colour, [220, 20, 20])).toBe(true)
    expect(near(got[1].colour, [20, 20, 220])).toBe(true)
    setPairColour(1, '#00ff00')
    got = pairColours()
    expect(got[1]).toEqual({ colour: '#00ff00', chosen: true })
    expect(got[0].chosen).toBe(false)
    setPairColour(1, null)
    expect(pairColours()[1].chosen).toBe(false)
    expect('colour' in useColorize.getState().projPairs[1]).toBe(false)
  })

  it('keeps a chosen colour through the pair being listed as complete and the picture switched', () => {
    setPairColour(0, '#123456')
    expect(completePairs(useColorize.getState().projPairs)[0].colour).toBe('#123456')
    expect(sheetsNow()[0].pairs[0].colour).toBe('#123456')
  })
})

describe('the pairs of a picture that goes', () => {
  // Red, with a small blue patch at the right, framed in white.
  const cols = 40, rows = 40
  const rgba = new Uint8Array(cols * rows * 4)
  for (let p = 0; p < cols * rows; p++) {
    const i = p % cols, j = Math.floor(p / cols)
    const edge = i < 4 || j < 4 || i >= cols - 4 || j >= rows - 4
    rgba.set(edge ? [255, 255, 255, 255] : i >= 30 && i < 35 && j >= 18 && j < 23 ? [20, 20, 220, 255] : [220, 20, 20, 255], p * 4)
  }
  const picture = { name: 'patch.png', url: 'blob:patch', rgba, cols, rows }
  const there = { model: [9, 9, 9] as [number, number, number], colour: '#ffffff' }
  beforeEach(() => {
    useColorize.setState({
      projSheets: [{ picture, pairs: [], groups: null, view: null }],
      projSheet: 0,
      projPicture: picture,
      projPairs: [
        { picture: [0.2, 0.5], model: [0, 0, 0] },
        { picture: [0.8, 0.5], model: [1, 0, 0] },
        { picture: [0.3, 0.2], model: [2, 0, 0], colour: '#00ff00', keep: true },
        { picture: [0.8, 0.5], model: [3, 0, 0], keep: false },
        { picture: [0, 0], model: [4, 0, 0] },
        { picture: [0.1, 0.1], model: null },
      ],
      projStep: 'model',
      projSpots: [there],
      projGroups: null,
      projColours: 2,
      projUsePalette: false,
      projKeepShare: 0.05,
      paint: null,
    })
  })

  it('stay as colour spots after those there, in their colours, kept to their parts as they were', () => {
    const read = pairColours().map((c) => c.colour)
    closeProjectionPicture()
    const s = useColorize.getState()
    expect(s.projPicture).toBeNull()
    expect(s.projPairs).toEqual([])
    expect(s.projStep).toBeNull()
    expect(read[0]).not.toBe(read[1])
    expect(s.projSpots).toEqual([
      there,
      { model: [0, 0, 0], colour: read[0] },
      // Kept by itself, its patch being small.
      { model: [1, 0, 0], colour: read[1], keep: true },
      { model: [2, 0, 0], colour: '#00ff00', keep: true },
      { model: [3, 0, 0], colour: read[1] },
      // On the backdrop: no colour, and nothing to keep to.
      { model: [4, 0, 0], colour: null },
    ])
  })

  it('add nothing when there are none', () => {
    useColorize.setState({ projPairs: [], projStep: null })
    closeProjectionPicture()
    expect(useColorize.getState().projSpots).toEqual([there])
  })
})

describe('the picture’s colours made the palette', () => {
  // Red on the left half, blue on the right, framed in white.
  const rgba = new Uint8Array(10 * 10 * 4)
  for (let p = 0; p < 100; p++) {
    const i = p % 10, j = Math.floor(p / 10)
    const edge = i === 0 || j === 0 || i === 9 || j === 9
    rgba.set(edge ? [255, 255, 255, 255] : i < 5 ? [220, 20, 20, 255] : [20, 20, 220, 255], p * 4)
  }
  const picture = { name: 'framed.png', url: 'blob:framed', rgba, cols: 10, rows: 10 }
  beforeEach(() => {
    useColorize.setState({
      projSheets: [{ picture, pairs: [], groups: null, view: null }],
      projSheet: 0,
      projPicture: picture,
      projPairs: [],
      projGroups: null,
      projColours: 3,
      projUsePalette: false,
      palette: ['#000000'],
      active: 0,
      paint: null,
    })
  })

  const reddish = (h: string) => parseInt(h.slice(1, 3), 16) > 150 && parseInt(h.slice(5, 7), 16) < 90
  const bluish = (h: string) => parseInt(h.slice(5, 7), 16) > 150 && parseInt(h.slice(1, 3), 16) < 90

  it('adds the colours kept, not the background, and reads the picture in the palette from then on', () => {
    paletteFromPicture('add')
    const s = useColorize.getState()
    expect(s.projUsePalette).toBe(true)
    expect(s.palette[0]).toBe('#000000')
    expect(s.palette).toHaveLength(3)
    expect(s.palette.some(reddish) && s.palette.some(bluish)).toBe(true)
  })

  it('replaces the palette with them', () => {
    paletteFromPicture('replace')
    const s = useColorize.getState()
    expect(s.palette).toHaveLength(2)
    expect(s.palette.some(reddish) && s.palette.some(bluish)).toBe(true)
  })

  it('reads the white backdrop as see-through, a cream in the palette left in', () => {
    useColorize.setState({ projUsePalette: true, palette: ['#dc1414', '#f7dbcd', '#1414dc'] })
    const g = colourGroups()!
    // The palette alone, none of it left out: the backdrop is cut out of
    // the picture instead.
    expect(g.colours).toHaveLength(3)
    expect(g.of).toEqual([0, 1, 2])
    expect(pixelsOf(picture)[3]).toBe(0)
  })
})

describe('a white backdrop and white inside the figure', () => {
  // 100 × 100: white round a brown figure, x and y 15–84, with white
  // teeth, 20 × 10, closed in by the brown at 40–59, 50–59.
  const cols = 100, rows = 100
  const rgba = new Uint8Array(cols * rows * 4)
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const inside = i >= 15 && i <= 84 && j >= 15 && j <= 84
      const teeth = i >= 40 && i <= 59 && j >= 50 && j <= 59
      rgba.set(teeth || !inside ? [250, 250, 250, 255] : [120, 60, 30, 255], (j * cols + i) * 4)
    }
  const picture = { name: 'grin.png', url: 'blob:grin', rgba, cols, rows }
  beforeEach(() => {
    useColorize.setState({
      projSheets: [{ picture, pairs: [], groups: null, view: null }],
      projSheet: 0,
      projPicture: picture,
      projPairs: [
        { picture: [0.5, 0.55], model: [0, 0, 0] },
        { picture: [0.05, 0.05], model: [1, 0, 0] },
      ],
      projGroups: null,
      projColours: 2,
      projUsePalette: false,
      palette: ['#000000'],
      active: 0,
      paint: null,
    })
  })

  it('cuts only the backdrop out, the teeth staying', () => {
    const cut = pixelsOf(picture)
    expect(cut[(1 * cols + 1) * 4 + 3]).toBe(0)
    expect(cut[(55 * cols + 50) * 4 + 3]).toBe(255)
    expect(cut[(20 * cols + 20) * 4 + 3]).toBe(255)
  })

  it('puts white in the palette, and a pair on the teeth reads white, one on the backdrop nothing', () => {
    paletteFromPicture('replace')
    const s = useColorize.getState()
    expect(s.palette).toHaveLength(2)
    expect(s.palette.some((h) => parseInt(h.slice(1, 3), 16) > 230 && parseInt(h.slice(5, 7), 16) > 230)).toBe(true)
    const read = pairColours()
    expect(parseInt(read[0].colour!.slice(1, 3), 16)).toBeGreaterThan(230)
    expect(read[1].colour).toBeNull()
  })
})

describe('several pictures of one model', () => {
  const pic = (name: string) => ({ name, url: `blob:${name}`, rgba: new Uint8Array(4), cols: 1, rows: 1 })
  beforeEach(() => {
    const front = { picture: pic('front.png'), pairs: [], groups: null, view: null }
    const back = { picture: pic('back.png'), pairs: [], groups: null, view: null }
    useColorize.setState({ projSheets: [front, back], projSheet: 0, projPicture: front.picture, projPairs: [], projGroups: null, projView: null, projStep: null })
  })

  it('keeps each picture’s pairs its own as they are switched', () => {
    startPair()
    pickPicture(0.1, 0.1)
    pickModel([1, 0, 0])
    showSheet(1)
    expect(useColorize.getState().projPicture?.name).toBe('back.png')
    expect(useColorize.getState().projPairs).toEqual([])
    expect(useColorize.getState().projStep).toBeNull()
    startPair()
    pickModel([2, 0, 0])
    pickPicture(0.9, 0.9)
    cancelPair()
    const all = sheetsNow()
    expect(completePairs(all[0].pairs)).toEqual([{ picture: [0.1, 0.1], model: [1, 0, 0] }])
    expect(completePairs(all[1].pairs)).toEqual([{ picture: [0.9, 0.9], model: [2, 0, 0] }])
    showSheet(0)
    expect(completePairs(useColorize.getState().projPairs)).toEqual([{ picture: [0.1, 0.1], model: [1, 0, 0] }])
  })

  it('shows the next picture when one is put away, and none after the last', () => {
    closeProjectionPicture()
    expect(useColorize.getState().projSheets).toHaveLength(1)
    expect(useColorize.getState().projPicture?.name).toBe('back.png')
    closeProjectionPicture()
    expect(useColorize.getState().projSheets).toHaveLength(0)
    expect(useColorize.getState().projPicture).toBeNull()
    expect(useColorize.getState().projSheet).toBe(-1)
  })

  it('drops every picture’s pairs for a new model, the pictures kept', () => {
    startPair()
    pickPicture(0.1, 0.1)
    pickModel([1, 0, 0])
    showSheet(1)
    startPair()
    pickPicture(0.2, 0.2)
    pickModel([2, 0, 0])
    forgetModel()
    expect(sheetsNow().map((sh) => completePairs(sh.pairs).length)).toEqual([0, 0])
    expect(sheetsNow()).toHaveLength(2)
  })
})

describe('the picture’s colours in the palette', () => {
  it('reuses a colour there, and adds the rest', () => {
    const { palette, labels } = mergeColours(['#ff0000', '#00ff00'], ['#00FF00', '#123456'])
    expect(palette).toEqual(['#ff0000', '#00ff00', '#123456'])
    expect(labels).toEqual([0, 2, 3])
  })

  it('takes the nearest when the palette is full', () => {
    const full = Array.from({ length: MAX_COLOURS }, (_, i) => (i === 7 ? '#fe0000' : '#000000'))
    const { palette, labels } = mergeColours(full, ['#ff0101'])
    expect(palette).toHaveLength(MAX_COLOURS)
    expect(labels).toEqual([0, 8])
  })
})
