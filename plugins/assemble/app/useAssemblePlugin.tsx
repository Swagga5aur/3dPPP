// SPDX-License-Identifier: AGPL-3.0-only
// The Assemble workspace's part in the app, for one render: the model taken
// in as one piece the first time the workspace is opened on it, the pieces
// drawn in the scan's place, the cut in hand over the selected one, and the
// panel — see src/plugins/api.ts for what each field of the runtime is.

import { useEffect } from 'react'
import { offeredPaint, useSurfacePaint } from '../../../src/app/surfacePaint'
import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { rigidApplyToPoints } from '../../../src/core/deviation/rigid'
import type { Vec3 } from '../../../src/core/types'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { useAssemble } from '../state/assembleStore'
import { AssemblePanel } from '../ui/AssemblePanel'
import { assembleSceneOf } from '../viewer/assembleScene'
import { msg } from '../words'
import { connectorsInEachArea, exportAllPieces, exportPiece, makeCut, paintIsNewer, startAgain, startFromModel, uncut } from './assembleActions'
import { clickAt, previewOf } from './assembleClicks'

export function useAssemblePlugin(host: PluginHost): PluginRuntime {
  const { sceneRef } = host
  const onAssemble = useShell((s) => s.workspace === 'assemble')
  const hasScan = useStore((s) => s.fileName !== null)
  const scanBusy = useStore((s) => s.busy)
  const pieces = useAssemble((s) => s.pieces)
  const palette = useAssemble((s) => s.palette)
  const bare = useAssemble((s) => s.bare)
  const selected = useAssemble((s) => s.selected)
  const tool = useAssemble((s) => s.tool)
  const placing = useAssemble((s) => s.placing)
  const explode = useAssemble((s) => s.explode)
  const ringClosed = useAssemble((s) => s.ringClosed)
  const shown = onAssemble && pieces.length > 0

  // The model taken in the first time the workspace is opened on it.
  useEffect(() => {
    if (onAssemble && hasScan && !scanBusy && pieces.length === 0) startFromModel(host)
  }, [onAssemble, hasScan, scanBusy, pieces.length, host])

  // And again when it is come back to with the model painted or posed
  // otherwise since and nothing cut that would be lost, or when the colours
  // of a file opened here have been read. Only then: an undo here goes to the
  // model as it was, and must not be overruled.
  const offered = useSurfacePaint((s) => offeredPaint(s.bySource)?.version ?? null)
  useEffect(() => {
    if (onAssemble && uncut() && paintIsNewer()) startFromModel(host)
  }, [onAssemble, offered, host])

  useEffect(() => {
    const scene = assembleSceneOf(sceneRef.current)
    if (!scene) return
    scene.onClick = (x, y) => clickAt(host, x, y)
    // A datum alignment moves the scan's vertices; the pieces move with them.
    scene.onPartMoved = (t) => {
      const now = useAssemble.getState().pieces
      if (now.length === 0) return
      useAssemble.setState({
        pieces: now.map((p) => {
          const positions = new Float32Array(p.mesh.positions)
          rigidApplyToPoints(t, positions)
          const rings = p.rings.map((ring) => {
            // The middle, and a step along the axis, moved alike.
            const at = Float32Array.from([...ring.at, ring.at[0] + ring.axis[0], ring.at[1] + ring.axis[1], ring.at[2] + ring.axis[2]])
            rigidApplyToPoints(t, at)
            return { ...ring, at: [at[0], at[1], at[2]] as Vec3, axis: [at[3] - at[0], at[4] - at[1], at[5] - at[2]] as Vec3 }
          })
          return { ...p, rings, mesh: { ...p.mesh, positions } }
        }),
      })
    }
  }, [sceneRef, host])

  useEffect(() => {
    assembleSceneOf(sceneRef.current)?.setShown(shown)
  }, [shown, sceneRef])
  useEffect(() => {
    assembleSceneOf(sceneRef.current)?.setPieces(pieces, palette, bare)
  }, [pieces, palette, bare, sceneRef])
  useEffect(() => {
    assembleSceneOf(sceneRef.current)?.setExplode(explode)
  }, [explode, pieces, sceneRef])
  useEffect(() => {
    const scene = assembleSceneOf(sceneRef.current)
    if (!scene) return
    scene.setFocus(selected, tool !== null, placing)
    scene.wantsCrosshair = placing || (tool === 'ring' && !ringClosed)
  }, [selected, tool, placing, ringClosed, pieces, sceneRef])

  // The cut in hand, drawn again whenever anything it is made from changes.
  const cutKey = useAssemble((s) => [s.planeAxis, s.planeTiltA, s.planeTiltB, s.planeShift, s.ringStops, s.ringClosed, s.connectors, s.connShape, s.connSize, s.connDepth, s.connKind, s.flexStyle, s.flexSpan, s.flexSize, s.flexGap, s.flexBend, s.flexTurn].join('|'))
  const stops = useAssemble((s) => s.ringStops)
  const connectors = useAssemble((s) => s.connectors)
  useEffect(() => {
    assembleSceneOf(sceneRef.current)?.setPreview(shown ? previewOf() : null)
  }, [shown, tool, selected, pieces, cutKey, stops, connectors, sceneRef])

  return {
    startPane: {
      title: msg('assemble.start.title'),
      blurb: msg('assemble.start.blurb'),
    },
    hideScan: shown,
    canSave: false,
    panel: (
      <AssemblePanel
        onOpenScan={(f) => void host.openScan(f)}
        onCut={() => void makeCut(host)}
        onEachArea={connectorsInEachArea}
        onExportAll={() => void exportAllPieces()}
        onExportPiece={(id) => void exportPiece(id)}
        onStartAgain={() => startAgain(host)}
      />
    ),
  }
}
