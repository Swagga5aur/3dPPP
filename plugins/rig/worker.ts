// SPDX-License-Identifier: AGPL-3.0-only
// Rig's part of the mesh worker: the passes over the whole model too long for
// the page — how far the surface is from the bones, a skeleton suggested,
// the plane between its two sides, and where a pose runs it into itself. It holds nothing between requests.

import type { WorkerPlugin } from '../../src/core/workerPluginApi'
import { bindDistances } from './core/bind'
import { fillBody } from './core/body'
import { findClashes } from './core/clash'
import { sidesOf } from './core/mirror'
import { RIG, type BindRequest, type ClashRequest, type SidesRequest, type SuggestRequest } from './core/protocol'
import { suggestSkeleton } from './core/suggest'
import { findWings, SHAPE_CELLS } from './core/wings'

const plugin: WorkerPlugin = {
  id: RIG,
  handle(op, payload) {
    if (op === 'bind') {
      const { positions, indices, groups } = payload as BindRequest
      const result = bindDistances(positions, indices, groups)
      return { result, transfer: [result.far.buffer] }
    }
    if (op === 'suggest') {
      const { positions, indices, limbs, kinds } = payload as SuggestRequest
      return { result: suggestSkeleton(positions, indices, limbs, undefined, undefined, kinds) }
    }
    if (op === 'wings') {
      const { positions, indices } = payload as SidesRequest
      const result = findWings(positions, indices)
      return { result, transfer: [result.at.buffer] }
    }
    if (op === 'sides') {
      const { positions, indices } = payload as SidesRequest
      // Less alike than a suggested skeleton asks: here it was asked for.
      return { result: sidesOf(fillBody(positions, indices, SHAPE_CELLS), 0.7) }
    }
    if (op === 'clash') {
      const { rest, posed, indices, alone } = payload as ClashRequest
      const result = findClashes(rest, posed, indices, alone)
      return { result, transfer: [result.points.buffer] }
    }
    throw new Error(`Rig has no operation "${op}".`)
  },
}

export default plugin
