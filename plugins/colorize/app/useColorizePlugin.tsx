// SPDX-License-Identifier: AGPL-3.0-only
// The Colourise workspace's part in the app, for one render: the paint of the
// scan on screen, drawn over it while the workspace is (viewer/paintScene),
// the fine brush armed or the app's marking tools in the colour in hand, and
// the panel — see src/plugins/api.ts for what each field of the runtime is.

import { useEffect } from 'react'
import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { useMark } from '../../../src/state/markStore'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { markedTriangles, TrianglePaint } from '../../../src/paint/trianglePaint'
import { commitPaint } from './colorizeHistory'
import { exportColours } from './exportColours'
import { applyPlate, plateAgain } from './imagePlate'
import { mayBeColoured, openInWorkspace, readScanColours } from './openColoured'
import { pairReach, painterAt, paintPairParts, spreadBare, takeView, wallTriangles } from './pictureProjection'
import { addSpotAt, addWallDot, clickModel, endSpotHold, holdSpot } from './modelMarks'
import { fillLimit, handColour, handLabel, MARK_FALLBACK, PAIR_COLOURS, partRadiusOf, SPOT_UNSET, useColorize, WALL_COLOUR } from '../state/colorizeStore'
import { offerPaint } from '../../../src/app/surfacePaint'
import { language, say } from '../../../src/i18n'
import { paintedMesh } from '../core/paintedMesh'

/** Counts the paint's offers to the other workspaces: each is newer. */
let offered = 0
import { ColorizePanel } from '../ui/ColorizePanel'
import { heldColourAt, SpotPalette } from '../ui/SpotPalette'
import { paintSceneOf } from '../../../src/paint/paintScene'
import { msg } from '../words'
import { useT } from '../useT'

/** Take the marking off the part once it has been used, so the colours under
 *  it show. */
function clearMarking(host: PluginHost): void {
  host.sceneRef.current?.clearPaint()
  useMark.getState().setCount(0)
}

/** Paint, or take the colour off, the whole triangles marked — the panel's
 *  buttons and Enter. */
function applyMarked(host: PluginHost, how: 'paint' | 'unpaint'): void {
  const scene = host.sceneRef.current
  const c = useColorize.getState()
  const marked = scene?.paintedVertices()
  if (!scene || !c.paint || !marked || marked.length === 0) return
  const vertices = c.paint.vertexPositions().length / 3
  const tris = markedTriangles(c.paint.indices, marked, vertices)
  const changed = c.paint.setTriangles(tris, how === 'paint' ? handLabel(c) : 0)
  paintSceneOf(scene).repaint(changed)
  if (changed.length > 0) {
    c.changed()
    commitPaint(msg(how === 'paint' ? 'colorize.history.paintMarked' : 'colorize.history.unpaint'))
  }
  clearMarking(host)
}

function clearAll(host: PluginHost): void {
  const c = useColorize.getState()
  if (!c.paint?.painted) return
  c.paint.clear()
  paintSceneOf(host.sceneRef.current)?.setPaint(c.paint, c.palette)
  c.changed()
  commitPaint(msg('colorize.history.clear'))
}

export function useColorizePlugin(host: PluginHost): PluginRuntime {
  const { sceneRef } = host
  const onColorize = useShell((s) => s.workspace === 'colorize')
  const hasScan = useStore((s) => s.fileName !== null)
  const scanBusy = useStore((s) => s.busy)
  const triangles = useStore((s) => s.triangleCount)
  const paint = useColorize((s) => s.paint)
  const palette = useColorize((s) => s.palette)
  const restored = useColorize((s) => s.restored)
  const tool = useColorize((s) => s.tool)
  const erase = useColorize((s) => s.erase)
  const label = useColorize(handLabel)
  const colour = useColorize(handColour)
  const diameter = useMark((s) => s.diameter)
  const version = useColorize((s) => s.version)

  // The scan's paint, read off it the first time the workspace is opened on
  // it: its welded triangles in the order a pick counts them, and a copy of
  // its vertices, which the viewport moves in place on an alignment. A 3MF's
  // is read whichever workspace is open: the colours it may have are for the
  // others too.
  useEffect(() => {
    if (!hasScan || scanBusy || paint || !(onColorize || mayBeColoured(host))) return
    const mesh = sceneRef.current?.scanMesh()
    if (!mesh) return
    const fresh = new TrianglePaint(new Float32Array(mesh.positions), mesh.indices.slice())
    fresh.prepare()
    useColorize.getState().attach(fresh)
    // A plate made from a picture is painted from it as it is read, and a
    // coloured 3MF in its own colours.
    if (!applyPlate(fresh)) void readScanColours(host, fresh)
  }, [onColorize, hasScan, scanBusy, triangles, paint, sceneRef, host])

  useEffect(() => {
    const scene = paintSceneOf(sceneRef.current)
    if (!scene) return
    scene.onPainted = () => useColorize.getState().changed()
    // A stroke is one step of the undo history, taken as it ends; while it
    // runs no undo moves the paint under it.
    scene.onStroke = (phase, erased, changed) => {
      useColorize.setState({ stroking: phase === 'start' })
      if (phase === 'end' && changed) commitPaint(msg(erased ? 'colorize.history.erase' : 'colorize.history.stroke'))
    }
    scene.onFilled = (erased) => commitPaint(msg(erased ? 'colorize.history.unfill' : 'colorize.history.fill'))
    scene.onParted = (erased) => commitPaint(msg(erased ? 'colorize.history.unpart' : 'colorize.history.part'))
    // Drawn again whole when the paint is put back by an undo or a project.
    scene.setPaint(paint, palette)
  }, [paint, palette, restored, sceneRef])

  useEffect(() => {
    paintSceneOf(sceneRef.current)?.setShown(onColorize)
  }, [onColorize, sceneRef])

  // The paint lent to the other workspaces — one that cuts the scan into
  // pieces carries the colours along — made into a mesh only when asked for.
  useEffect(() => {
    if (!paint?.painted) {
      offerPaint('colorize', null)
      return
    }
    offerPaint('colorize', {
      source: say(language(), msg('colorize.tab.label')),
      version: ++offered,
      palette,
      bare: MARK_FALLBACK,
      surface: () => {
        const shown = sceneRef.current?.scanMesh()?.positions
        const positions = shown && shown.length === paint.vertexPositions().length ? shown : paint.vertexPositions()
        return paintedMesh(paint, positions)
      },
    })
  }, [paint, palette, version, restored, sceneRef])

  // The app draws a coloured file's colours on the scan itself. Once they are
  // read only the paint is to show, or a model cleared would still wear them.
  const ownColours = useStore((s) => s.showScanColors)
  const paintOnly = useColorize((s) => s.fileColours !== null) && onColorize
  useEffect(() => {
    sceneRef.current?.setScanColors(ownColours && !paintOnly)
  }, [ownColours, paintOnly, sceneRef])

  // A pair's spot on the model picked by a click on the scan: the tools that
  // paint on a click or a drag stand aside meanwhile.
  // So are a colour spot, made by a double click while picking pairs, and a
  // wall's dots while one is drawn.
  const t = useT()
  const projPairs = useColorize((s) => s.projPairs)
  const projSpots = useColorize((s) => s.projSpots)
  const projWalls = useColorize((s) => s.projWalls)
  const wallDrawing = useColorize((s) => s.projWallDrawing) && onColorize && hasScan && paint !== null
  const spotting = useColorize((s) => s.projSpotting) && onColorize && hasScan && paint !== null
  const pairPicking = useColorize((s) => s.projStep !== null) && onColorize && hasScan && paint !== null
  const picking = pairPicking || wallDrawing || spotting
  const showPainter = useColorize((s) => s.projShowPainter) && onColorize && hasScan && paint !== null && !picking
  useEffect(() => {
    const dots = projWalls.flatMap((w) => w.dots)
    paintSceneOf(sceneRef.current)?.setPairs(
      [...projPairs.map((p) => p.model), ...projSpots.map((s) => s.model), ...dots],
      [
        ...projPairs.map((_, i) => PAIR_COLOURS[i % PAIR_COLOURS.length]),
        ...projSpots.map((s) => s.colour ?? SPOT_UNSET),
        ...dots.map(() => WALL_COLOUR),
      ],
      wallDrawing ? addWallDot : spotting ? addSpotAt : pairPicking ? clickModel : null,
      // Numbered as in the panel and on the picture; a wall's dots plain.
      [...projPairs.map((_, i) => String(i + 1)), ...projSpots.map((_, i) => t('colorize.spots.mark', { n: i + 1 })), ...dots.map(() => null)],
      // Held rather than clicked, a colour spot in a colour chosen there and
      // then — while picking pairs too, where it leaves the pair waiting.
      spotting || pairPicking ? holdSpot : null,
    )
  }, [projPairs, projSpots, projWalls, pairPicking, wallDrawing, spotting, paint, sceneRef, t])
  // Hidden by hand, the marks still show while being placed: a dot clicked
  // where nothing shows would be a guess.
  // Shown unless switched off: a state from before the setting (a hot
  // reload keeping the old store) has none, and shows them.
  const marksShown = useColorize((s) => s.projShowMarks !== false) || picking
  useEffect(() => {
    paintSceneOf(sceneRef.current)?.setMarksShown(marksShown)
  }, [marksShown, paint, sceneRef])
  // The walls drawn, as the triangles they cover.
  const sizeNow = useStore((s) => s.modelSize)
  const partRadiusNow = useColorize((s) => partRadiusOf(s, sizeNow))
  useEffect(() => {
    const scene = paintSceneOf(sceneRef.current)
    if (!scene) return
    scene.setWallLine(paint && onColorize ? wallTriangles(paint) : [], WALL_COLOUR)
  }, [projWalls, paint, onColorize, partRadiusNow, sceneRef])

  // A pair or spot under the pointer — its mark on the model, or its row in
  // the panel — shows what it paints: its part, and where its colour spread
  // the last time the pairs painted.
  const hovered = useColorize((s) => s.projHover)
  const pocketsNow = useColorize((s) => (s.partPockets ? s.partPocketShare : null))
  useEffect(() => {
    const scene = paintSceneOf(sceneRef.current)
    if (!scene) return
    scene.onHoldEnd = (at) => endSpotHold(at ? heldColourAt(at.x, at.y) : -1)
    scene.onMarkHover = (i) => {
      const { projPairs: pairs, projSpots: spots } = useColorize.getState()
      const at = i === null ? null : i < pairs.length ? { kind: 'pair' as const, index: i } : i < pairs.length + spots.length ? { kind: 'spot' as const, index: i - pairs.length } : null
      const was = useColorize.getState().projHover
      if (at?.kind !== was?.kind || at?.index !== was?.index) useColorize.setState({ projHover: at })
    }
  }, [sceneRef])
  useEffect(() => {
    const scene = paintSceneOf(sceneRef.current)
    if (!scene) return
    const reach = hovered && onColorize && paint ? pairReach(hovered) : null
    const colour = !hovered ? '' : hovered.kind === 'pair' ? PAIR_COLOURS[hovered.index % PAIR_COLOURS.length] : (projSpots[hovered.index]?.colour ?? SPOT_UNSET)
    scene.setReach(reach ? { ...reach, colour } : null)
  }, [hovered, onColorize, paint, version, projPairs, projSpots, projWalls, partRadiusNow, pocketsNow, sceneRef])

  const brushOn = onColorize && hasScan && tool === 'brush' && paint !== null && !picking
  useEffect(() => {
    paintSceneOf(sceneRef.current)?.setBrush(brushOn ? { radius: diameter / 2, label, colour, erase } : null)
  }, [brushOn, diameter, label, colour, erase, sceneRef])

  const fillOn = onColorize && hasScan && tool === 'fill' && paint !== null && !picking
  const maxAngle = useColorize(fillLimit)
  useEffect(() => {
    paintSceneOf(sceneRef.current)?.setFill(fillOn ? { label: erase ? 0 : label, maxAngle } : null)
  }, [fillOn, label, erase, maxAngle, sceneRef])

  const partOn = onColorize && hasScan && tool === 'part' && paint !== null && !picking
  const modelSize = useStore((s) => s.modelSize)
  const partRadius = useColorize((s) => partRadiusOf(s, modelSize))
  const pocketShare = useColorize((s) => (s.partPockets ? s.partPocketShare : null))
  const alike = useColorize((s) => (s.partAlike ? s.partAlikeShare : null))
  useEffect(() => {
    const scene = paintSceneOf(sceneRef.current)
    if (!scene) return
    scene.onPockets = (choice) => useColorize.setState({ pocketChoice: choice })
    scene.onAlike = (choice) => useColorize.setState({ alikeChoice: choice })
    scene.setPart(partOn ? { label: erase ? 0 : label, radius: partRadius, colour, pocketShare, alike } : null)
  }, [partOn, label, erase, partRadius, colour, pocketShare, alike, paint, sceneRef])

  return {
    startPane: {
      title: msg('colorize.panel.start.title'),
      blurb: msg('colorize.panel.start.blurb'),
    },
    // The app's marking tools, for whole triangles: drawn in the colour in
    // hand, and only marking — the panel's buttons say what happens to it.
    // While a pair, a spot or a wall's dot is being picked over it, the
    // marking stays shown, its tools stood down.
    marking:
      onColorize && hasScan && tool === 'mark' && !picking
        ? { color: colour, gestures: true }
        : onColorize && hasScan && picking && tool === 'mark'
          ? { color: colour, gestures: false }
          : null,
    paintChange: () => true,
    // Which pair painted the surface under the pointer — not while pairs or
    // a wall's dots are being picked, which have the pointer to themselves.
    hoverReadout: showPainter,
    readingAt: (hit) => {
      if (!showPainter || hit.onReference) return null
      const said = painterAt(hit.faceIndex)
      return said ? { ...said, value: 0, x: hit.clientX, y: hit.clientY } : null
    },
    overlay: <SpotPalette />,
    panel: (
      <ColorizePanel
        onOpenScan={(f) => void openInWorkspace(host, f)}
        onPaint={() => applyMarked(host, 'paint')}
        onUnpaint={() => applyMarked(host, 'unpaint')}
        onClearMarking={() => clearMarking(host)}
        onClearAll={() => clearAll(host)}
        onExport={() => void exportColours(sceneRef.current)}
        onPictureAgain={() => void plateAgain(host)}
        onTakeView={() => takeView(host)}
        onPairParts={() => paintPairParts(host)}
        onSpread={() => spreadBare(host)}
        onPockets={(how) => paintSceneOf(sceneRef.current)?.resolvePockets(how)}
        onAlike={(how) => paintSceneOf(sceneRef.current)?.resolveAlike(how)}
      />
    ),
  }
}
