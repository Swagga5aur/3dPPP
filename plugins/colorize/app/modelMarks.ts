// SPDX-License-Identifier: AGPL-3.0-only
// What is placed on the model alone, beside the pictures' pairs: colour
// spots — a spot given a colour by hand, for what no picture shows — and
// walls, a few dots joined along the grooves, that no colour spreads
// across (core/seams.ts SeamField.wall).

import type { Vec3 } from '../../../src/core/types'
import { useStore } from '../../../src/state/store'
import type { Hex } from '../../../src/paint/palette'
import { useColorize, wallsDone, type ColorizeState } from '../state/colorizeStore'
import { cancelPair, pickModel } from './pictureProjection'

/** Two clicks on the model this close in time, milliseconds, and in place,
 *  as a share of the model's size, are a double click. */
const DOUBLE_MS = 450
const DOUBLE_NEAR = 0.02

/** The last click while picking pairs, and the pairs as they were before
 *  it: a second click on it undoes it and makes a colour spot instead. */
let lastClick: { at: Vec3; time: number; pairs: ColorizeState['projPairs']; step: ColorizeState['projStep'] } | null = null

/** A click on the model while picking pairs, whichever spot the pair
 *  waits for: its spot on the model — moved, if it has one and waits for
 *  the picture's — or, clicked again straight away, a colour spot. */
export function clickModel(at: Vec3): void {
  const s = useColorize.getState()
  if (s.projStep === null) return
  const now = performance.now()
  const size = useStore.getState().modelSize
  if (lastClick && now - lastClick.time < DOUBLE_MS && Math.hypot(at[0] - lastClick.at[0], at[1] - lastClick.at[1], at[2] - lastClick.at[2]) <= DOUBLE_NEAR * size) {
    useColorize.setState({ projPairs: lastClick.pairs, projStep: lastClick.step, projSpots: [...s.projSpots, { model: lastClick.at, colour: null }] })
    lastClick = null
    return
  }
  lastClick = { at, time: now, pairs: s.projPairs, step: s.projStep }
  if (s.projStep === 'picture') {
    const pairs = s.projPairs.slice()
    pairs[pairs.length - 1] = { ...pairs[pairs.length - 1], model: at }
    useColorize.setState({ projPairs: pairs })
    return
  }
  pickModel(at)
}

export function setSpotColour(index: number, colour: Hex | null): void {
  const spots = useColorize.getState().projSpots.slice()
  if (!spots[index]) return
  spots[index] = { ...spots[index], colour }
  useColorize.setState({ projSpots: spots })
}

/** Have a spot paint its part and no further, or spread as the rest do. */
export function setSpotKeep(index: number, keep: boolean): void {
  const spots = useColorize.getState().projSpots.slice()
  if (!spots[index]) return
  const { keep: _was, ...rest } = spots[index]
  spots[index] = keep ? { ...rest, keep: true } : rest
  useColorize.setState({ projSpots: spots })
}

export function removeSpot(index: number): void {
  useColorize.setState({ projSpots: useColorize.getState().projSpots.filter((_, i) => i !== index) })
}

/** Place colour spots by clicking the model, with no picture: each in the
 *  colour in hand, so a colour is chosen in the palette and clicked on. Pair
 *  picking and a wall being drawn stop. */
export function startSpots(): void {
  cancelPair()
  const s = useColorize.getState()
  useColorize.setState({ projSpotting: true, projWalls: wallsDone(s), projWallDrawing: false, projWallFrom: null })
}

export function stopSpots(): void {
  useColorize.setState({ projSpotting: false })
}

/** A click on the model while placing spots: a spot in the colour in hand. */
export function addSpotAt(at: Vec3): void {
  const s = useColorize.getState()
  if (!s.projSpotting) return
  const colour = s.palette[s.active] ?? null
  useColorize.setState({ projSpots: [...s.projSpots, { model: at, colour }] })
}

/** A press held on the model: the palette opens over it, at (x, y) on the
 *  page. */
export function holdSpot(model: Vec3, x: number, y: number): void {
  useColorize.setState({ projSpotHold: { model, x, y } })
}

/** The held press over: let go on the palette's colour `index`, a spot is
 *  set there in it, and it is the colour in hand for the clicks that
 *  follow; on none (−1), nothing is set. A pair half picked waits on. */
export function endSpotHold(index: number): void {
  const s = useColorize.getState()
  const hold = s.projSpotHold
  if (!hold) return
  const colour = s.palette[index]
  useColorize.setState({ projSpotHold: null, ...(colour ? { projSpots: [...s.projSpots, { model: hold.model, colour }] } : {}) })
  if (colour) s.setActive(index)
}

/** Begin a wall: clicks on the model add its dots, pair picking stopped.
 *  Closed round, a ring, from the first: shown closed as it is drawn. */
export function startWall(): void {
  cancelPair()
  const s = useColorize.getState()
  useColorize.setState({ projWalls: [...wallsDone(s), { dots: [], ring: true }], projWallDrawing: true, projWallFrom: null, projSpotting: false })
}

/** Take up a wall drawn already, to add dots to its end or take them back:
 *  it is drawn last while edited and goes back to its place when done. */
export function editWall(index: number): void {
  cancelPair()
  const s = useColorize.getState()
  const walls = wallsDone(s)
  if (index < 0 || index >= walls.length) return
  const [wall] = walls.splice(index, 1)
  useColorize.setState({ projWalls: [...walls, { ...wall, ring: true }], projWallDrawing: true, projWallFrom: index, projSpotting: false })
}

/** The wall being drawn, changed by `change`. */
function drawn(change: (dots: Vec3[]) => Vec3[]): void {
  const s = useColorize.getState()
  if (!s.projWallDrawing || s.projWalls.length === 0) return
  const walls = s.projWalls.slice()
  const last = walls[walls.length - 1]
  walls[walls.length - 1] = { ...last, dots: change(last.dots) }
  useColorize.setState({ projWalls: walls })
}

export function addWallDot(at: Vec3): void {
  drawn((dots) => [...dots, at])
}

/** Take back the last dot of the wall being drawn. */
export function undoWallDot(): void {
  drawn((dots) => dots.slice(0, -1))
}

/** Done drawing: the wall closed round, back in its place if edited; one
 *  of fewer than two dots, no wall, goes. */
export function finishWall(): void {
  useColorize.setState({ projWalls: wallsDone(useColorize.getState()), projWallDrawing: false, projWallFrom: null })
}

export function removeWall(index: number): void {
  const s = useColorize.getState()
  // The wall being edited goes back after those before its place: one fewer.
  const from = s.projWallFrom !== null && index < s.projWallFrom ? s.projWallFrom - 1 : s.projWallFrom
  useColorize.setState({ projWalls: s.projWalls.filter((_, i) => i !== index), projWallFrom: from })
}
