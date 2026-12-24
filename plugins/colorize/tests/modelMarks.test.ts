// SPDX-License-Identifier: AGPL-3.0-only
// What is placed on the model alone: a colour spot by a double click while
// picking pairs, and walls drawn a few dots at a time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addSpotAt, addWallDot, clickModel, editWall, finishWall, removeSpot, removeWall, setSpotColour, startSpots, startWall, stopSpots, undoWallDot } from '../app/modelMarks'
import { forgetModel, startPair } from '../app/pictureProjection'
import { useColorize } from '../state/colorizeStore'

beforeEach(() => {
  vi.useFakeTimers()
  useColorize.setState({ projPairs: [], projStep: null, projSpots: [], projWalls: [], projWallDrawing: false, projWallFrom: null, projSpotting: false })
})
afterEach(() => vi.useRealTimers())

describe('a colour spot', () => {
  it('is placed by a click, with no picture, in the colour in hand', () => {
    useColorize.setState({ palette: ['#ff0000', '#00ff00'], active: 1, projPicture: null })
    startSpots()
    expect(useColorize.getState().projSpotting).toBe(true)
    addSpotAt([1, 2, 3])
    useColorize.setState({ active: 0 })
    addSpotAt([4, 5, 6])
    expect(useColorize.getState().projSpots).toEqual([
      { model: [1, 2, 3], colour: '#00ff00' },
      { model: [4, 5, 6], colour: '#ff0000' },
    ])
    // A wall, or picking pairs, takes the clicks over; spots stop.
    startWall()
    expect(useColorize.getState().projSpotting).toBe(false)
    addSpotAt([7, 8, 9])
    expect(useColorize.getState().projSpots).toHaveLength(2)
    startSpots()
    expect(useColorize.getState().projWallDrawing).toBe(false)
    startPair()
    expect(useColorize.getState().projSpotting).toBe(false)
    stopSpots()
  })

  it('comes of a double click on the model while picking, the click’s half pair undone', () => {
    startPair()
    clickModel([1, 2, 3])
    expect(useColorize.getState().projPairs[0].model).toEqual([1, 2, 3])
    clickModel([1, 2, 3])
    const s = useColorize.getState()
    expect(s.projSpots).toEqual([{ model: [1, 2, 3], colour: null }])
    expect(s.projPairs).toEqual([{ picture: null, model: null }])
    expect(s.projStep).toBe('either')
  })

  it('comes of a double click while the pair waits for its spot on the picture, too', () => {
    startPair()
    clickModel([1, 2, 3])
    expect(useColorize.getState().projStep).toBe('picture')
    // The second click of the double click arrives with the pair waiting on
    // the picture: it must still be the pair's, not the brush's.
    clickModel([1, 2, 3])
    const s = useColorize.getState()
    expect(s.projSpots).toHaveLength(1)
    expect(s.projPairs).toEqual([{ picture: null, model: null }])
  })

  it('moves the waiting pair’s spot on the model on a single click', () => {
    startPair()
    clickModel([1, 2, 3])
    vi.advanceTimersByTime(1000)
    clickModel([4, 5, 6])
    expect(useColorize.getState().projPairs).toEqual([{ picture: null, model: [4, 5, 6] }])
    expect(useColorize.getState().projSpots).toEqual([])
  })

  it('does not from two clicks apart in time, each the next pair’s spot', () => {
    startPair()
    clickModel([1, 2, 3])
    vi.advanceTimersByTime(1000)
    clickModel([1, 2, 3])
    expect(useColorize.getState().projSpots).toEqual([])
  })

  it('takes a colour, and can be removed', () => {
    useColorize.setState({ projSpots: [{ model: [0, 0, 0], colour: null }, { model: [1, 1, 1], colour: null }] })
    setSpotColour(1, '#123456')
    expect(useColorize.getState().projSpots[1].colour).toBe('#123456')
    removeSpot(0)
    expect(useColorize.getState().projSpots).toEqual([{ model: [1, 1, 1], colour: '#123456' }])
  })
})

describe('a wall', () => {
  it('takes its dots one click at a time, one taken back, and stays once finished', () => {
    startWall()
    addWallDot([0, 0, 0])
    addWallDot([1, 0, 0])
    addWallDot([2, 0, 0])
    undoWallDot()
    finishWall()
    const s = useColorize.getState()
    expect(s.projWallDrawing).toBe(false)
    expect(s.projWalls).toEqual([
      {
        dots: [
          [0, 0, 0],
          [1, 0, 0],
        ],
        ring: true,
      },
    ])
  })

  it('is taken up again to add dots, and goes back to its place, others removed meanwhile', () => {
    const wall = (x: number) => ({ dots: [[x, 0, 0], [x, 1, 0]] as [number, number, number][], ring: true })
    useColorize.setState({ projWalls: [wall(0), wall(1), wall(2)] })
    editWall(1)
    let s = useColorize.getState()
    expect(s.projWallDrawing).toBe(true)
    expect(s.projWalls[2].dots[0][0]).toBe(1)
    addWallDot([1, 2, 0])
    undoWallDot()
    addWallDot([1, 3, 0])
    finishWall()
    s = useColorize.getState()
    expect(s.projWallDrawing).toBe(false)
    expect(s.projWalls.map((w) => w.dots[0][0])).toEqual([0, 1, 2])
    expect(s.projWalls[1].dots).toEqual([[1, 0, 0], [1, 1, 0], [1, 3, 0]])
    // Editing the last, the first removed meanwhile: it goes back last.
    editWall(2)
    removeWall(0)
    finishWall()
    expect(useColorize.getState().projWalls.map((w) => w.dots[0][0])).toEqual([1, 2])
    // Another taken up while one is edited: the first goes back first.
    editWall(0)
    editWall(1)
    finishWall()
    expect(useColorize.getState().projWalls.map((w) => w.dots[0][0])).toEqual([1, 2])
  })

  it('edited down to one dot goes, as no wall', () => {
    useColorize.setState({ projWalls: [{ dots: [[0, 0, 0], [1, 0, 0]], ring: true }] })
    editWall(0)
    undoWallDot()
    finishWall()
    expect(useColorize.getState().projWalls).toEqual([])
  })

  it('of one dot, no wall, goes when finished; clicks add nothing when not drawing', () => {
    startWall()
    addWallDot([0, 0, 0])
    finishWall()
    addWallDot([1, 1, 1])
    expect(useColorize.getState().projWalls).toEqual([])
  })

  it('ends as pair picking begins, and goes with the model', () => {
    startWall()
    addWallDot([0, 0, 0])
    addWallDot([1, 0, 0])
    startPair()
    expect(useColorize.getState().projWallDrawing).toBe(false)
    expect(useColorize.getState().projWalls).toHaveLength(1)
    removeWall(0)
    expect(useColorize.getState().projWalls).toEqual([])
    useColorize.setState({ projWalls: [{ dots: [[0, 0, 0], [1, 0, 0]], ring: false }], projSpots: [{ model: [0, 0, 0], colour: '#ffffff' }] })
    forgetModel()
    expect(useColorize.getState().projWalls).toEqual([])
    expect(useColorize.getState().projSpots).toEqual([])
  })
})
