// SPDX-License-Identifier: AGPL-3.0-only
// The skeleton's, the pose's and the still area's part in the undo history:
// each joint placed, moved or taken out, each turn and each stroke is one
// step.

import type { Words } from '../../../src/i18n'
import { historyAction, registerHistory } from '../../../src/state/historyStore'
import type { PaintSnapshot } from '../../../src/paint/trianglePaint'
import type { Joint, Pose } from '../core/skeleton'
import { useRig } from '../state/rigStore'
import { msg } from '../words'

interface RigHistoryValue {
  joints: readonly Joint[]
  nextId: number
  pose: Pose
  fixed: PaintSnapshot | null
  owners: readonly number[]
  soft: number
}

let last: RigHistoryValue | null = null

function capture(): RigHistoryValue {
  const { joints, nextId, pose, fixed, owners, soft } = useRig.getState()
  if (!last || last.joints !== joints || last.pose !== pose || last.fixed !== fixed || last.owners !== owners || last.soft !== soft) last = { joints, nextId, pose, fixed, owners, soft }
  return last
}

/** The still area put back, or taken off with null. On another mesh than it
 *  was painted on it waits for the model to be taken in again. */
export function restoreFixed(fixed: PaintSnapshot | null): void {
  const { area, restored } = useRig.getState()
  if (area && !fixed) area.clear()
  const fits = !area || !fixed || area.restore(fixed)
  useRig.setState({ fixed, restored: restored + 1, ...(fits ? {} : { area: null, mesh: null }) })
}

/** Change the skeleton, the pose or the area as one step of the history. */
export function rigStep(action: Words, patch: Partial<RigHistoryValue> & { selected?: number | null }): void {
  historyAction(msg('history.step', { area: msg('rig.tab.label'), action }), () => useRig.setState({ ...patch, clashes: null, notice: null }))
}

export const registerRigHistory = (): (() => void) =>
  registerHistory({
    sections: [
      {
        key: 'rig',
        capture,
        apply: (value) => {
          const v = value as RigHistoryValue
          const { selected, fixed } = useRig.getState()
          if (v.fixed !== fixed) restoreFixed(v.fixed)
          useRig.setState({ ...v, selected: v.joints.some((j) => j.id === selected) ? selected : (v.joints.at(-1)?.id ?? null), clashes: null, notice: null })
        },
        compare: 'identity',
        bytes: (value) => {
          const { joints, fixed } = value as RigHistoryValue
          return joints.length * 200 + (fixed ? fixed.flat.length + fixed.pieces.size * 512 : 0)
        },
      },
    ],
    blocked: () => useRig.getState().busy || useRig.getState().stroking,
  })
