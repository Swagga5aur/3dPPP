// SPDX-License-Identifier: AGPL-3.0-only
// The Rig workspace's part in the app, for one render: the model taken in
// when the workspace is opened on it, drawn in the scan's place as the pose
// bends it, the skeleton over it, and the panel — see src/plugins/api.ts for
// what each field of the runtime is.

import { useEffect } from 'react'
import { useSurfacePaint } from '../../../src/app/surfacePaint'
import { rigidApplyToPoints } from '../../../src/core/deviation/rigid'
import type { Vec3 } from '../../../src/core/types'
import { paintSceneOf } from '../../../src/paint/paintScene'
import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { useMark } from '../../../src/state/markStore'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { movedBoth, pairOf } from '../core/mirror'
import { inOrder, moved, movesOf, pivotsOf, reach, turnedAbout, turningOf, type Joint, type Quat } from '../core/skeleton'
import { placesKey, useRig } from '../state/rigStore'
import { RigPanel } from '../ui/RigPanel'
import { WingDialog } from '../ui/WingDialog'
import { rigSceneOf } from '../viewer/rigScene'
import { msg } from '../words'
import { addJoint, bindSurface, boundNow, checkClashes, commitFixed, labelInHand, paintColour, drag, dragFrom, paintToTake, posedPositions, setMirror, sidesNow, suggestJoints, suggestWithWings, answerWings, clickWing, WING_COLOURS, takeModel, withOther } from './rigActions'

/** What is painted here lets the model's colours show through. */
const COAT = 0.7
/** The joint opposite the one in hand: its orange, paler. */
const LIKE = '#ffcf94'

export function useRigPlugin(host: PluginHost): PluginRuntime {
  const { sceneRef } = host
  const onRig = useShell((s) => s.workspace === 'rig')
  const hasScan = useStore((s) => s.fileName !== null)
  const scanBusy = useStore((s) => s.busy)
  const paint = useSurfacePaint((s) => paintToTake(s.bySource)?.version ?? null)
  const { mesh, palette, bare, joints, pose, selected, mode, one, bound, busy, clashes, area, fixed, restored, soft, tool, erase, partShare, owners, paintFor, mirror, sides, asking } = useRig()
  const diameter = useMark((s) => s.diameter)
  const modelSize = useStore((s) => s.modelSize)
  const paintVersion = useRig((s) => s.paintVersion)
  const shown = onRig && mesh !== null

  // The model taken in when the workspace is opened on it, and again once it
  // has been painted otherwise. The skeleton stays: it is by place, not by
  // vertex.
  useEffect(() => {
    if (onRig && hasScan && !scanBusy && !busy && (!mesh || paint !== paintVersion)) takeModel(host)
  }, [onRig, hasScan, scanBusy, busy, mesh, paint, paintVersion, host])

  useEffect(() => {
    const scene = rigSceneOf(sceneRef.current)
    if (!scene) return
    scene.onClick = (id, x, y) => {
      const s = useRig.getState()
      if (s.busy) return true
      if (s.asking) return clickWing(scene.pickArea(x, y)?.faceIndex ?? null)
      if (id !== null) {
        useRig.setState({ selected: id, notice: null })
        return true
      }
      if (s.mode !== 'build') return false
      const at = scene.insideAt(x, y, true)
      if (at) addJoint(at)
      return at !== null
    }
    scene.onDrag = (id, phase, to, x, y) => {
      const s = useRig.getState()
      const what = s.mode === 'build' ? 'joint' : 'pose'
      if (phase === 'start') useRig.setState({ selected: id })
      const from = dragFrom()
      if (phase !== 'move' || !from) return drag(what, phase, null)
      if (what === 'pose') return drag(what, phase, { pose: withOther(from.joints, from.pose, reach(from.joints, from.pose, id, to, s.one)) })
      const at = scene.keepInside(x, y, to)
      const sides = sidesNow()
      drag(what, phase, { joints: sides ? movedBoth(from.joints, sides, id, at) : from.joints.map((j) => (j.id === id ? { ...j, at } : j)) })
    }
    scene.onTurn = (pivot, axis, phase, angle) => {
      const from = dragFrom()
      drag('turn', phase, phase === 'move' && from ? { pose: withOther(from.joints, from.pose, turnedAbout(from.joints, from.pose, pivot, axis, angle)) } : null)
    }
    // A datum alignment moves the scan's vertices; the skeleton moves with
    // them, its turns about axes turned alike.
    scene.onPartMoved = (t) => {
      const s = useRig.getState()
      const put = (points: Float32Array) => {
        rigidApplyToPoints(t, points)
        return points
      }
      const place = (p: Vec3): Vec3 => {
        const a = put(Float32Array.from(p))
        return [a[0], a[1], a[2]]
      }
      const zero = place([0, 0, 0])
      const axis = (q: Quat): Quat => {
        const a = place([q[0], q[1], q[2]])
        return [a[0] - zero[0], a[1] - zero[1], a[2] - zero[2], q[3]]
      }
      useRig.setState({
        mesh: s.mesh && { ...s.mesh, positions: put(new Float32Array(s.mesh.positions)) },
        joints: s.joints.map((j) => ({ ...j, at: place(j.at) })),
        pose: Object.fromEntries(Object.entries(s.pose).map(([id, q]) => [id, axis(q)])),
        clashes: null,
        // The plane between the sides went with it, and may lie aslant now.
        mirror: false,
        sides: null,
      })
    }
  }, [sceneRef, host, mesh])

  useEffect(() => {
    rigSceneOf(sceneRef.current)?.setShown(shown)
  }, [shown, sceneRef])
  useEffect(() => {
    rigSceneOf(sceneRef.current)?.setMesh(mesh, palette, bare)
  }, [mesh, palette, bare, sceneRef])

  // What stays still or goes with a joint, painted with Colourise's tools on
  // the model unposed: a colour for each, the next one's at the end.
  const forId = paintFor === 'joint' ? (selected ?? 0) : 0
  const colours = [...owners, forId].map(paintColour).join()
  const fixing = shown && mode === 'fix' && !busy
  useEffect(() => {
    const scene = rigSceneOf(sceneRef.current), brush = paintSceneOf(sceneRef.current, 'rig', COAT)
    if (!scene || !brush) return
    scene.setArea(area)
    // A joint takes a click before the brush does, but not from a stroke.
    brush.pick = (x, y) => (scene.overJoint(x, y) && !useRig.getState().stroking ? null : scene.pickArea(x, y))
    brush.onStroke = (phase, erased, changed) => {
      useRig.setState({ stroking: phase === 'start' })
      if (phase === 'end' && changed) commitFixed(erased)
    }
    brush.onFilled = commitFixed
    brush.onParted = commitFixed
    if (asking) brush.setPaint(asking, WING_COLOURS)
    else brush.setPaint(area, colours.split(','))
  }, [area, restored, colours, asking, sceneRef])
  useEffect(() => {
    const scene = rigSceneOf(sceneRef.current), brush = paintSceneOf(sceneRef.current, 'rig', COAT)
    if (!scene || !brush) return
    if (fixing) area?.prepare()
    scene.asleep = mode === 'fix' && paintFor === 'still'
    scene.chooses = mode === 'fix'
    brush.setShown(shown && (mode === 'fix' || asking !== null))
    const own = labelInHand({ ...useRig.getState(), owners, paintFor, selected }), colour = paintColour(forId)
    const label = erase ? 0 : own
    brush.setBrush(fixing && tool === 'brush' ? { radius: diameter / 2, label: own, colour, erase } : null)
    brush.setFill(fixing && tool === 'fill' ? { label, maxAngle: null } : null)
    brush.setPart(fixing && tool === 'part' ? { label, radius: partShare * Math.max(modelSize, 1e-6), colour, pocketShare: null, alike: null } : null)
  }, [shown, fixing, mode, area, tool, erase, diameter, partShare, modelSize, owners, paintFor, selected, forId, asking, sceneRef])

  // The surface hung on the skeleton once it is to be posed, and again when a
  // joint has moved.
  const places = placesKey(joints)
  const ready = boundNow({ ...useRig.getState(), bound, mesh, joints }) !== null
  useEffect(() => {
    if (shown && mode === 'pose' && !ready && !busy) void bindSurface(host)
  }, [shown, mode, ready, busy, places, host])

  // Placing joints, the model stands as it was made; posing, as it is bent.
  const posing = mode === 'pose' && ready
  useEffect(() => {
    if (!shown || !mesh) return
    rigSceneOf(sceneRef.current)?.setPositions(posing ? (posedPositions() ?? mesh.positions) : mesh.positions)
  }, [shown, mesh, palette, bare, posing, pose, joints, fixed, soft, owners, sceneRef])

  useEffect(() => {
    const scene = rigSceneOf(sceneRef.current)
    if (!scene) return
    scene.places = mode === 'build' && !busy && !asking
    const moves = movesOf(joints, posing ? pose : {})
    const at = (j: Joint) => moved(moves.get(j.id)!, j.at)
    // Out of the way while it is asked what the parts are: it is replaced.
    const list = asking ? [] : inOrder(joints)
    // The one in hand's like, which does as it does.
    const like = mirror && mode !== 'fix' && selected !== null ? pairOf(joints, sides, selected)[1] : undefined
    const where = new Map(list.map((j) => [j.id, at(j)]))
    scene.setSkeleton(
      list.map((j) => ({
        id: j.id,
        at: where.get(j.id)!,
        from: j.parent === null ? null : where.get(j.parent)!,
        // While painting, those that something is painted for in its colour.
        colour: mode === 'fix' && (owners.includes(j.id) || (paintFor === 'joint' && j.id === selected && j.parent !== null)) ? paintColour(j.id) : j.id === like ? LIKE : undefined,
        look: j.id === selected && !(mode === 'fix' && paintFor === 'still') ? 'selected' : j.parent === null ? 'first' : 'plain',
        drags: !busy && (mode === 'build' || (posing && pivotsOf(joints, j.id, one).length > 0)),
      })),
    )
    const turning = posing && !busy && selected !== null ? turningOf(joints, pose, selected) : null
    scene.setRings(turning && { ...turning, at: where.get(selected!)! })
  }, [joints, pose, posing, selected, mode, one, busy, owners, paintFor, mirror, sides, asking, sceneRef])

  useEffect(() => {
    rigSceneOf(sceneRef.current)?.setClashes(posing ? clashes : null)
  }, [clashes, posing, sceneRef])

  // Looked over once the pose has stood a moment.
  useEffect(() => {
    if (!shown || !posing) return
    const wait = setTimeout(() => {
      if (!dragFrom()) void checkClashes(host)
    }, 700)
    return () => clearTimeout(wait)
  }, [shown, posing, pose, joints, fixed, soft, owners, host])

  return {
    overlay: shown && asking ? <WingDialog onDone={() => void answerWings(host)} /> : null,
    startPane: { title: msg('rig.start.title'), blurb: msg('rig.start.blurb') },
    hideScan: shown,
    canSave: joints.length > 0 || fixed !== null,
    panel: <RigPanel onOpenScan={(f) => void host.openScan(f)} onSuggest={(limbs) => void (limbs === null ? suggestWithWings(host) : suggestJoints(host, limbs))} onMirror={(on) => void setMirror(host, on)} />,
  }
}
