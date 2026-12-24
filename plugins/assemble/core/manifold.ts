// SPDX-License-Identifier: AGPL-3.0-only
// Manifold (Apache-2.0), the solid modelling the cuts and connectors are made
// with, loaded in the mesh worker on first use: half a megabyte of
// WebAssembly that a session which never cuts never fetches. A failed load is
// not kept, so the next cut tries again. Its own copy of the loader, so the
// workspace stands without any other plugin.

import type { ManifoldToplevel } from 'manifold-3d'
import wasmUrl from 'manifold-3d/manifold.wasm?url'

let loading: Promise<ManifoldToplevel> | null = null

export function loadManifold(): Promise<ManifoldToplevel> {
  loading ??= import('manifold-3d')
    .then(async ({ default: Module }) => {
      const wasm = await Module({ locateFile: () => wasmUrl })
      wasm.setup()
      return wasm
    })
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}
