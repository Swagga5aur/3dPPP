// SPDX-License-Identifier: AGPL-3.0-only
// Assemble's part of the mesh worker: a cut and its connectors made with
// Manifold, on the piece the page sends, and the pieces sent back. It holds
// nothing between requests — the pieces are the page's.

import type { WorkerPlugin } from '../../src/core/workerPluginApi'
import { cutByPlane, cutByRing } from './core/cutSolid'
import { loadManifold } from './core/manifold'
import { ASSEMBLE, pieceBuffers, type CutRequest } from './core/protocol'
import { SidesJoined } from './core/ringCut'
import { msg } from './words'

const plugin: WorkerPlugin = {
  id: ASSEMBLE,
  async handle(op, payload, ctx) {
    if (op !== 'cut') throw new Error(`Assemble has no operation "${op}".`)
    const req = payload as CutRequest
    ctx.progress(msg('assemble.progress.cutting'))
    const needsSolid = req.how === 'plane' || req.flex !== null || req.held.length > 0 || (req.connectors !== null && req.connectors.points.length > 0)
    const wasm = needsSolid ? await loadManifold() : null
    const make = (wasm: Awaited<ReturnType<typeof loadManifold>> | null) =>
      req.how === 'plane'
        ? cutByPlane(wasm!, req.piece, req.origin, req.normal, req.connectors, req.capLabel, req.flex, req.held)
        : cutByRing(wasm, req.piece, req.ring, req.connectors, req.capLabel, req.flex, req.held)
    let result
    try {
      result = make(wasm)
    } catch (error) {
      // A ring round a part with a tunnel past it takes a solid after all.
      if (wasm || !(error instanceof SidesJoined)) throw error
      result = make(await loadManifold())
    }
    const transfer = [...pieceBuffers(result.plus), ...pieceBuffers(result.minus), ...result.dowels.flatMap(pieceBuffers)]
    return { result, transfer }
  },
}

export default plugin
