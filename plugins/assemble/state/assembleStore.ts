// SPDX-License-Identifier: AGPL-3.0-only
// The Assemble workspace's state: the pieces the model is cut into, the cut
// in hand — a flat one or a ring — and the connectors placed on its face,
// with how they are made.

import { create } from 'zustand'
import type { Message } from '../../../src/i18n'
import type { Vec3 } from '../../../src/core/types'
import type { FlexSpan, FlexStyle, JointRing } from '../core/flexJoint'
import type { PieceMesh } from '../core/pieceMesh'

/** A piece's ring of a flexible joint; the piece it is linked to has one of
 *  the same joint. */
export interface PieceRing extends JointRing {
  joint: number
}

export interface Piece {
  /** Unique for the life of the session. */
  id: number
  name: string
  mesh: PieceMesh
  /** Its colour while the model is unpainted: an index into PIECE_TINTS. */
  tint: number
  /** A loose dowel made by a cut, rather than a piece of the model. */
  dowel: boolean
  /** Its rings of the flexible joints it is part of. */
  rings: readonly PieceRing[]
}

/** The pieces' own colours on an unpainted model, one after another. */
export const PIECE_TINTS = ['#7aa6d8', '#e0a458', '#8cc084', '#d4879c', '#a99bd6', '#6fc2c0', '#d8c76a', '#c98f6b'] as const
export const DOWEL_TINT = '#cfc6b4'

export type AssembleTool = 'plane' | 'ring' | null
export type PlaneAxis = 'x' | 'y' | 'z'
export type ConnectorKind = 'peg' | 'dowel' | 'flex'
export type ConnectorShape = 'round' | 'square'

/** A connector placed on the face of the cut in hand, in the face's own
 *  two coordinates (see core/cutFace). */
export interface PlacedConnector {
  x: number
  y: number
}

/** Sizes of a connector, mm: what they start at, and their bounds. */
export const CONNECTOR_DEFAULTS = { size: 4, depth: 5, clearance: 0.15 } as const
export const CONNECTOR_RANGE = { size: { min: 0.5, max: 100 }, depth: { min: 0.5, max: 200 }, clearance: { min: 0, max: 5 } } as const
/** A flexible joint: the air between its parts, mm — as printed-in-place
 *  toys have it — and how far it swings each way, degrees. */
export const FLEX_DEFAULTS = { bend: 20, turn: 0 } as const
export const FLEX_RANGE = { gap: { min: 0.2, max: 3 }, bend: { min: 5, max: 40 }, turn: { min: -90, max: 90 } } as const
export const TILT_RANGE = 90

interface AssembleState {
  pieces: readonly Piece[]
  nextId: number
  /** The colours the pieces' labels name — null for an unpainted model —
   *  and the colour of a bare triangle. */
  palette: readonly string[] | null
  bare: string
  /** The paint the pieces were made from: its offer's version, or null for
   *  none. */
  paintVersion: number | null
  /** How large the model is made, as a share of its size as loaded. */
  scale: number
  selected: number | null
  tool: AssembleTool

  planeAxis: PlaneAxis
  /** The plane turned off its axis, degrees: about the first of the other
   *  two axes, then the second. */
  planeTiltA: number
  planeTiltB: number
  /** How far the plane stands from the selected piece's middle, along its
   *  direction, mm. */
  planeShift: number

  /** The ring's stops: vertices of the selected piece, in order. */
  ringStops: readonly number[]
  ringClosed: boolean

  connectors: readonly PlacedConnector[]
  /** A click on the cut's face places a connector, or takes one away. */
  placing: boolean
  connKind: ConnectorKind
  connShape: ConnectorShape
  connSize: number
  connDepth: number
  connClearance: number
  /** The peg stands on the cut's + side, or its −. */
  pegOnPlus: boolean
  /** How a flexible joint is held together. */
  flexStyle: FlexStyle
  /** Where along the joint the cut goes, or null for as is usual for it. */
  flexSpan: FlexSpan | null
  /** A flexible joint's rings: how thick, mm, or null for as thick as fits. */
  flexSize: number | null
  /** Null for as is usual for the style. */
  flexGap: number | null
  flexBend: number
  /** How far the joint is turned about the cut's direction, degrees: which
   *  way it swings. */
  flexTurn: number
  /** The colour the face a cut opens is given: that of the surface round
   *  it, or a colour of the palette by its label. */
  capColour: 'around' | number

  /** How far the pieces are drawn apart, 0 to 1. */
  explode: number
  busy: boolean
  /** What the last cut said, or why it could not be made. */
  notice: { text: Message; bad: boolean } | null

  setTool(tool: AssembleTool): void
  select(id: number | null): void
  setPlane(patch: Partial<Pick<AssembleState, 'planeAxis' | 'planeTiltA' | 'planeTiltB' | 'planeShift'>>): void
  setConnector(patch: Partial<Pick<AssembleState, 'connKind' | 'connShape' | 'connSize' | 'connDepth' | 'connClearance' | 'pegOnPlus' | 'capColour' | 'flexStyle' | 'flexSpan' | 'flexSize' | 'flexGap' | 'flexBend' | 'flexTurn'>>): void
  setPlacing(on: boolean): void
  setExplode(v: number): void
  addStop(v: number): void
  closeRing(): void
  dropStop(): void
  clearCut(): void
  toggleConnector(c: PlacedConnector, near: number): void
  addConnectors(cs: readonly PlacedConnector[]): void
  removeConnector(i: number): void
  rename(id: number, name: string): void
}

/** What a new cut starts from: no ring, no connectors. */
const freshCut = { ringStops: [] as number[], ringClosed: false, connectors: [] as PlacedConnector[], placing: false }

export const useAssemble = create<AssembleState>((set, get) => ({
  pieces: [],
  nextId: 1,
  palette: null,
  bare: '#8b9099',
  paintVersion: null,
  scale: 1,
  selected: null,
  tool: null,
  planeAxis: 'z',
  planeTiltA: 0,
  planeTiltB: 0,
  planeShift: 0,
  ringStops: [],
  ringClosed: false,
  connectors: [],
  placing: false,
  connKind: 'peg',
  connShape: 'round',
  connSize: CONNECTOR_DEFAULTS.size,
  connDepth: CONNECTOR_DEFAULTS.depth,
  connClearance: CONNECTOR_DEFAULTS.clearance,
  pegOnPlus: false,
  flexStyle: 'rings',
  flexSpan: null,
  flexSize: null,
  flexGap: null,
  flexBend: FLEX_DEFAULTS.bend,
  flexTurn: FLEX_DEFAULTS.turn,
  capColour: 'around',
  explode: 0,
  busy: false,
  notice: null,

  setTool: (tool) => set({ tool: get().tool === tool ? null : tool, ...freshCut, planeShift: 0, notice: null }),
  select: (id) => {
    if (id === get().selected) return
    set({ selected: id, ...freshCut, planeShift: 0 })
  },
  setPlane: (patch) => {
    // A new direction puts the plane through the middle again.
    const turned = patch.planeAxis !== undefined && patch.planeAxis !== get().planeAxis
    set({ ...patch, ...(turned ? { planeShift: 0, planeTiltA: 0, planeTiltB: 0 } : {}) })
  },
  setConnector: (patch) => {
    // A cut has one flexible joint, or any number of the others.
    const was = get().connKind
    const other = patch.connKind !== undefined && patch.connKind !== was && (patch.connKind === 'flex' || was === 'flex')
    set({ ...patch, ...(other ? { connectors: [], placing: false } : {}) })
  },
  setPlacing: (placing) => set({ placing }),
  setExplode: (explode) => set({ explode: Math.min(1, Math.max(0, explode)) }),
  addStop: (v) => {
    const s = get()
    if (s.ringClosed || s.ringStops[s.ringStops.length - 1] === v) return
    set({ ringStops: [...s.ringStops, v] })
  },
  closeRing: () => {
    if (get().ringStops.length >= 2) set({ ringClosed: true })
  },
  dropStop: () => {
    const s = get()
    if (s.ringClosed) set({ ringClosed: false, connectors: [], placing: false })
    else set({ ringStops: s.ringStops.slice(0, -1) })
  },
  clearCut: () => set({ ...freshCut }),
  toggleConnector: (c, near) => {
    if (get().connKind === 'flex') {
      set({ connectors: [c], placing: false })
      return
    }
    const list = get().connectors
    const hit = list.findIndex((o) => Math.hypot(o.x - c.x, o.y - c.y) < near)
    set({ connectors: hit >= 0 ? list.filter((_, i) => i !== hit) : [...list, c] })
  },
  addConnectors: (cs) => set({ connectors: [...get().connectors, ...cs] }),
  removeConnector: (i) => set({ connectors: get().connectors.filter((_, k) => k !== i) }),
  rename: (id, name) => set({ pieces: get().pieces.map((p) => (p.id === id ? { ...p, name } : p)) }),
}))

/** The direction of the plane in hand: its axis turned by its two tilts. */
export function planeNormal(axis: PlaneAxis, tiltA: number, tiltB: number): Vec3 {
  const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2
  const i = (k + 1) % 3
  const j = (k + 2) % 3
  const a = (tiltA * Math.PI) / 180
  const b = (tiltB * Math.PI) / 180
  // The axis turned about axis i by a, then about axis j by b.
  const n = [0, 0, 0]
  n[k] = Math.cos(a)
  n[j] = -Math.sin(a)
  const nk = n[k]
  const ni = n[i]
  n[k] = nk * Math.cos(b)
  n[i] = ni + nk * Math.sin(b)
  const len = Math.hypot(n[0], n[1], n[2])
  return [n[0] / len, n[1] / len, n[2] / len]
}
