// SPDX-License-Identifier: AGPL-3.0-only
// The pieces' part in the undo history: starting from the model, and each
// cut, is one step. A step keeps the list of pieces as it stood — the same
// object until a cut replaces it, the pieces themselves shared between the
// steps either side — so a step costs only the pieces it made.

import { historyAction, registerHistory } from '../../../src/state/historyStore'
import type { Words } from '../../../src/i18n'
import { useAssemble, type Piece } from '../state/assembleStore'
import { msg } from '../words'

export interface AssembleHistoryValue {
  pieces: readonly Piece[]
  nextId: number
  palette: readonly string[] | null
  bare: string
  paintVersion: number | null
  scale: number
}

let last: AssembleHistoryValue | null = null

function capture(): AssembleHistoryValue {
  const s = useAssemble.getState()
  if (!last || last.pieces !== s.pieces || last.palette !== s.palette || last.paintVersion !== s.paintVersion) {
    last = { pieces: s.pieces, nextId: s.nextId, palette: s.palette, bare: s.bare, paintVersion: s.paintVersion, scale: s.scale }
  }
  return last
}

const weigh = (v: AssembleHistoryValue) =>
  v.pieces.reduce((n, p) => n + p.mesh.positions.byteLength + p.mesh.indices.byteLength + (p.mesh.labels?.byteLength ?? 0), 0)

/** "Assemble: Cut". */
export const step = (action: Words): Words => msg('history.step', { area: msg('assemble.tab.label'), action })

/** Put the pieces in place as one step of the history. */
export function commitPieces(action: Words, value: Omit<AssembleHistoryValue, 'bare'> & { bare?: string }, selected: number | null): void {
  historyAction(step(action), () => {
    useAssemble.setState({ ...value, selected, tool: null, ringStops: [], ringClosed: false, connectors: [], placing: false, planeShift: 0 })
  })
}

export function registerAssembleHistory(): () => void {
  return registerHistory({
    sections: [
      {
        key: 'assemble',
        capture,
        apply: (value) => {
          const v = value as AssembleHistoryValue
          const s = useAssemble.getState()
          const selected = v.pieces.some((p) => p.id === s.selected) ? s.selected : null
          useAssemble.setState({ ...v, selected, ringStops: [], ringClosed: false, connectors: [], placing: false })
        },
        compare: 'identity',
        bytes: (value) => weigh(value as AssembleHistoryValue),
      },
    ],
    blocked: () => useAssemble.getState().busy,
  })
}
