// SPDX-License-Identifier: AGPL-3.0-only
// The Rig workspace in the viewport: the model in its painted colours, in the
// scan's place, bent as the pose has it; the skeleton drawn over it, its
// joints a size on screen; and the red marks where the surface runs into
// itself. A joint under the cursor takes the plain left-drag from the camera.

import * as THREE from 'three'
import { MeshBVH, type MeshBVHOptions } from 'three-mesh-bvh'
import type { Rigid } from '../../../src/core/deviation/rigid'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { SceneLayerHost } from '../../../src/viewer/sceneLayers'
import { applyFinish } from '../../../src/viewer/viewThemes'
import type { SurfaceHit } from '../../../src/paint/paintScene'
import type { TrianglePaint } from '../../../src/paint/trianglePaint'
import type { RigMesh } from '../state/rigStore'

/** The option the typings leave out, as src/viewer/bvh.ts gives it: the tree
 *  sorts a list of its own, never the index, which holds the colours' runs. */
const INDIRECT = { indirect: true } as MeshBVHOptions

export interface ShownJoint {
  id: number
  at: Vec3
  /** Where its bone comes from. */
  from: Vec3 | null
  look: 'first' | 'plain' | 'selected'
  /** The colour it is drawn in, in place of its look's. */
  colour?: string
  /** A drag on it does something. */
  drags: boolean
}

const LOOKS = { first: '#94a3b8', plain: '#f8fafc', selected: '#ff8a00' } as const
const BONE = '#7dd3fc'
const CLASH = '#ef4444'
/** Half a joint's width on screen, and how near a click takes it, pixels. */
const JOINT_PIXELS = 6
const NEAR_PIXELS = 13
/** The rings that turn a joint: along the limb, then the two across it; how
 *  large, how thick, and how near the pointer takes one, pixels. */
const RINGS = ['#facc15', '#f472b6', '#34d399'] as const
const RING_PIXELS = 46
const RING_THICK = 1.5
const RING_NEAR = 7

/** The rings round the joint in hand, in the scan's frame. */
export interface ShownRings {
  /** The joint they turn. */
  pivot: number
  at: Vec3
  axes: readonly Vec3[]
}

type Phase = 'start' | 'move' | 'end' | 'cancel'

export class RigScene {
  private host: SceneLayerHost
  private group = new THREE.Group()
  private skeleton = new THREE.Group()
  private marks = new THREE.Group()
  private mesh: THREE.Mesh | null = null
  private materials: THREE.MeshStandardMaterial[] = []
  private taken: RigMesh | null = null
  /** The model unposed: what a joint is placed in. */
  private bvh: MeshBVH | null = null
  private joints: readonly ShownJoint[] = []
  private balls: THREE.Mesh[] = []
  private hoops = new THREE.Group()
  private rings: ShownRings | null = null
  private litRing = -1
  private shown = false
  private hot = false
  private stopDrag: (() => void) | null = null
  /** A click on a joint, or, with null, elsewhere: true when it was taken. */
  onClick: ((joint: number | null, x: number, y: number) => boolean) | null = null
  /** A joint dragged: `to` in the scan's frame, across the screen from where
   *  it was, and the pointer. */
  onDrag: ((joint: number, phase: Phase, to: Vec3, x: number, y: number) => void) | null = null
  /** A ring dragged: `angle` radians about `axis` since it was taken. */
  onTurn: ((pivot: number, axis: Vec3, phase: Phase, angle: number) => void) | null = null
  /** A datum alignment moved the scan: the skeleton moves with it. */
  onPartMoved: ((t: Rigid) => void) | null = null
  /** A click elsewhere places a joint. */
  places = false
  /** The surface is being painted: the skeleton only shows. */
  asleep = false
  /** It is painted to go with a joint: a joint takes a click, no more. */
  chooses = false
  /** The scan, and the tree a brush finds it by. */
  private area: TrianglePaint | null = null
  private areaBvh: MeshBVH | null = null

  constructor(scene: SceneManager) {
    this.host = scene.layerHost()
    this.group.name = 'rig'
    this.group.add(this.skeleton, this.hoops, this.marks)
    this.group.visible = false
    this.host.partGroup.add(this.group)
    scene.addLayer({
      order: 20,
      covers: true,
      pointerDown: (e) => this.press(e),
      click: (x, y) => (this.shown && !this.asleep && this.onClick ? this.onClick(this.jointAt(x, y)?.id ?? null, x, y) : false),
      hover: (at, covered) => this.hover(covered ? null : at),
      tick: () => this.size(),
      themeChanged: (theme) => this.materials.forEach((m) => applyFinish(m, theme)),
      partMoved: (t) => {
        this.areaBvh = null
        this.onPartMoved?.(t)
      },
      navTargets: () => (this.shown && this.mesh ? [this.mesh] : []),
      frameBox: () => (this.shown && this.mesh ? new THREE.Box3().setFromObject(this.mesh) : null),
      dispose: () => this.dispose(),
    })
  }

  setShown(shown: boolean): void {
    if (!shown) {
      this.stopDrag?.()
      if (this.shown) this.host.setCursor('')
      this.heat(false)
    }
    this.shown = shown
    this.group.visible = shown
    this.host.invalidate()
  }

  /** The model to draw, in its colours: `palette` by label, null unpainted. */
  setMesh(model: RigMesh | null, palette: readonly string[] | null, bare: string): void {
    this.dropMesh()
    this.taken = model
    if (model) {
      const { positions, indices, labels } = model
      const n = indices.length / 3
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
      const colours = labels && palette ? [bare, ...palette] : [bare]
      // The triangles sorted by colour, a draw each.
      const from = new Uint32Array(colours.length + 1)
      const colourOf = (t: number) => (labels && labels[t] < colours.length ? labels[t] : 0)
      for (let t = 0; t < n; t++) from[colourOf(t) + 1]++
      for (let k = 0; k < colours.length; k++) from[k + 1] += from[k]
      const at = from.slice(), index = new Uint32Array(n * 3)
      for (let t = 0; t < n; t++) {
        const to = at[colourOf(t)]++ * 3
        index[to] = indices[t * 3]
        index[to + 1] = indices[t * 3 + 1]
        index[to + 2] = indices[t * 3 + 2]
      }
      geometry.setIndex(new THREE.BufferAttribute(index, 1))
      this.materials = colours.map((color, k) => {
        if (from[k + 1] > from[k]) geometry.addGroup(from[k] * 3, (from[k + 1] - from[k]) * 3, k)
        const m = new THREE.MeshStandardMaterial({ color, flatShading: true, side: THREE.DoubleSide })
        applyFinish(m, this.host.theme())
        return m
      })
      this.mesh = new THREE.Mesh(geometry, this.materials)
      this.mesh.name = 'rig-model'
      // Its vertices move under it: never judged off screen by where they were.
      this.mesh.frustumCulled = false
      this.group.add(this.mesh)
    }
    this.host.invalidate()
  }

  /** The scan's triangles as they are painted on: what pickArea finds. */
  setArea(area: TrianglePaint | null): void {
    if (area === this.area) return
    this.area = area
    this.areaBvh = null
  }

  /** The scan under a client point — hidden behind the model drawn in its
   *  place, it is not picked by the viewport. */
  pickArea(x: number, y: number): SurfaceHit | null {
    if (!this.area) return null
    const p = this.area.vertexPositions(), { indices } = this.area
    this.areaBvh ??= treeOf(p, indices)
    const hit = this.areaBvh.raycastFirst(this.rayAt(x, y), THREE.DoubleSide)
    if (!hit || hit.faceIndex == null) return null
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(p, indices[hit.faceIndex! * 3 + k] * 3))
    const flat = new THREE.Triangle(a, b, c)
    const n = flat.getNormal(new THREE.Vector3()), w = flat.getBarycoord(hit.point, new THREE.Vector3()) ?? new THREE.Vector3(1, 0, 0)
    return { point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z], faceIndex: hit.faceIndex, weights: [w.x, w.y, w.z] }
  }

  /** Draw the model with its vertices at `positions`. */
  setPositions(positions: Float32Array): void {
    const g = this.mesh?.geometry
    if (!g || g.getAttribute('position').array === positions) return
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    g.boundingBox = null
    g.boundingSphere = null
    this.host.invalidate()
  }

  setSkeleton(joints: readonly ShownJoint[]): void {
    this.joints = joints
    clear(this.skeleton)
    const over = (color: string, opacity = 1) => new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false })
    for (const j of joints) {
      if (!j.from) continue
      const a = new THREE.Vector3(...j.from), b = new THREE.Vector3(...j.at)
      const length = a.distanceTo(b)
      if (length < 1e-9) continue
      // Widest near the joint that turns it, so that it shows which way the
      // skeleton goes.
      const wide = Math.min(0.06 * length, 0.02 * this.host.modelRadius())
      const shape = new THREE.CylinderGeometry(wide / 4, wide, length, 6)
      const bone = new THREE.Mesh(shape, over(BONE, 0.75))
      bone.position.copy(a).add(b).multiplyScalar(0.5)
      bone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).divideScalar(length))
      bone.renderOrder = 10
      this.skeleton.add(bone)
    }
    this.balls = joints.map((j) => {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), over(j.colour ?? LOOKS[j.look]))
      const rim = new THREE.Mesh(new THREE.SphereGeometry(1.35, 16, 12), over('#0f172a'))
      ball.position.set(...j.at)
      rim.renderOrder = 11
      ball.renderOrder = 12
      ball.add(rim)
      this.skeleton.add(ball)
      return ball
    })
    this.size()
    this.host.requestHover()
    this.host.invalidate()
  }

  setRings(rings: ShownRings | null): void {
    this.rings = rings
    clear(this.hoops)
    rings?.axes.forEach((axis, k) => {
      const material = new THREE.MeshBasicMaterial({ color: RINGS[k], transparent: true, depthTest: false })
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(1, RING_THICK / RING_PIXELS, 8, 64), material)
      hoop.position.set(...rings.at)
      hoop.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...axis))
      // Under the joints, which take a press before a ring does.
      hoop.renderOrder = 10.5
      this.hoops.add(hoop)
    })
    this.light(this.litRing)
    this.size()
    this.host.requestHover()
    this.host.invalidate()
  }

  /** The ring under the pointer, or dragged, drawn full. */
  private light(ring: number): void {
    this.litRing = ring
    this.hoops.children.forEach((h, k) => {
      ;((h as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = ring === k ? 1 : 0.6
    })
    this.host.invalidate()
  }

  setClashes(points: Float32Array | null): void {
    clear(this.marks)
    if (points && points.length > 0) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(points, 3))
      const dots = new THREE.Points(g, new THREE.PointsMaterial({ color: CLASH, size: 5, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.8 }))
      dots.renderOrder = 9
      dots.frustumCulled = false
      this.marks.add(dots)
    }
    this.host.invalidate()
  }

  /** The joints a size on screen, whatever the zoom. */
  private size(): void {
    const r = JOINT_PIXELS * this.host.worldPerPixel()
    this.balls.forEach((b, i) => b.scale.setScalar(this.joints[i]?.look === 'selected' ? r * 1.25 : r))
    this.hoops.children.forEach((h) => h.scale.setScalar(RING_PIXELS * this.host.worldPerPixel()))
  }

  private toScreen(p: Vec3): { x: number; y: number } {
    const v = new THREE.Vector3(...p).applyMatrix4(this.host.partGroup.matrixWorld).project(this.host.camera())
    const r = this.host.canvasRect()
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }

  private jointAt(x: number, y: number): ShownJoint | null {
    let best: ShownJoint | null = null, bestD = NEAR_PIXELS
    for (const j of this.joints) {
      const s = this.toScreen(j.at)
      const d = Math.hypot(s.x - x, s.y - y)
      if (d < bestD) [best, bestD] = [j, d]
    }
    return best
  }

  /** Which ring is under a client point; -1 for none. */
  private ringAt(x: number, y: number): number {
    let best = -1, bestD = RING_NEAR
    this.rings?.axes.forEach((axis, k) => {
      const { u, v, r } = this.across(axis)
      const c = new THREE.Vector3(...this.rings!.at)
      let last: { x: number; y: number } | null = null
      for (let i = 0; i <= 48; i++) {
        const a = (Math.PI * i) / 24
        const p = c.clone().addScaledVector(u, r * Math.cos(a)).addScaledVector(v, r * Math.sin(a))
        const s = this.toScreen([p.x, p.y, p.z])
        if (last) {
          const dx = s.x - last.x, dy = s.y - last.y
          const f = Math.max(0, Math.min(1, ((x - last.x) * dx + (y - last.y) * dy) / (dx * dx + dy * dy || 1)))
          const d = Math.hypot(last.x + f * dx - x, last.y + f * dy - y)
          if (d < bestD) [best, bestD] = [k, d]
        }
        last = s
      }
    })
    return best
  }

  /** Two lines square to an axis, a quarter turn from the first to the
   *  second, and a ring's radius. */
  private across(axis: Vec3): { u: THREE.Vector3; v: THREE.Vector3; r: number } {
    const n = new THREE.Vector3(...axis)
    const u = (Math.abs(n.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(n).normalize()
    return { u, v: n.clone().cross(u), r: RING_PIXELS * this.host.worldPerPixel() }
  }

  private rayAt(x: number, y: number): THREE.Ray {
    this.host.setPickRay(x, y)
    return this.host.raycaster.ray.clone().applyMatrix4(new THREE.Matrix4().copy(this.host.partGroup.matrixWorld).invert())
  }

  /** The middle of the body under a client point: halfway between where the
   *  line of sight goes in and comes out, and `centred`, halfway across it
   *  the narrowest way too — so a click on an arm lands in its middle. */
  insideAt(x: number, y: number, centred: boolean): Vec3 | null {
    if (!this.taken) return null
    this.bvh ??= treeOf(this.taken.positions, this.taken.indices)
    const ray = this.rayAt(x, y)
    const hits = this.bvh.raycast(ray, THREE.DoubleSide).map((h) => h.distance).sort((a, b) => a - b)
    if (hits.length === 0) return null
    const inAt = hits[0], outAt = hits.find((d) => d > inAt + 1e-4 * this.host.modelRadius()) ?? inAt
    const at = ray.at((inAt + outAt) / 2, new THREE.Vector3())
    if (centred) {
      const side = new THREE.Vector3(1, 0, 0).cross(ray.direction)
      if (side.lengthSq() < 0.01) side.set(0, 1, 0).cross(ray.direction)
      side.normalize()
      let narrowest = Infinity
      const best = at.clone()
      for (let i = 0; i < 16; i++) {
        const dir = side.clone().applyAxisAngle(ray.direction, (Math.PI * i) / 16)
        const one = this.bvh.raycastFirst(new THREE.Ray(at, dir), THREE.DoubleSide)
        const two = this.bvh.raycastFirst(new THREE.Ray(at, dir.clone().negate()), THREE.DoubleSide)
        if (!one || !two || one.distance + two.distance >= narrowest) continue
        narrowest = one.distance + two.distance
        best.copy(at).addScaledVector(dir, (one.distance - two.distance) / 2)
      }
      at.copy(best)
    }
    return [at.x, at.y, at.z]
  }

  /** Whether a click at a client point would take a joint. */
  overJoint(x: number, y: number): boolean {
    return this.shown && !this.asleep && this.jointAt(x, y) !== null
  }

  /** Where a joint dragged to `to`, under the pointer, stays: at its own
   *  depth while that is inside the body, else in the middle of the part of
   *  the body nearest to it. */
  keepInside(x: number, y: number, to: Vec3): Vec3 {
    if (!this.taken) return to
    this.bvh ??= treeOf(this.taken.positions, this.taken.indices)
    const ray = this.rayAt(x, y)
    const own = new THREE.Vector3(...to).sub(ray.origin).dot(ray.direction)
    const least = 1e-4 * this.host.modelRadius()
    const hits = this.bvh.raycast(ray, THREE.DoubleSide).map((h) => h.distance).sort((a, b) => a - b).filter((d, i, all) => i === 0 || d > all[i - 1] + least)
    let best = own, off = Infinity
    for (let i = 0; i + 1 < hits.length; i += 2) {
      const [a, b] = [hits[i], hits[i + 1]]
      const o = Math.max(a - own, own - b, 0)
      if (o < off) [best, off] = [o === 0 ? own : (a + b) / 2, o]
    }
    const at = ray.at(best, new THREE.Vector3())
    return [at.x, at.y, at.z]
  }

  private heat(on: boolean): void {
    if (on === this.hot) return
    this.hot = on
    this.host.claimDrag(on)
  }

  private hover(at: { x: number; y: number } | null): boolean {
    if (this.stopDrag) return true
    if (!this.shown || this.asleep) {
      if (this.litRing >= 0) this.light(-1)
      this.heat(false)
      return false
    }
    const joint = at ? this.jointAt(at.x, at.y) : null
    const ring = at && !joint ? this.ringAt(at.x, at.y) : -1
    if (ring !== this.litRing) this.light(ring)
    this.heat((joint?.drags ?? false) || ring >= 0)
    // The brush under it says how the cursor looks elsewhere.
    if (this.chooses && !joint) return false
    this.host.setCursor(joint ? (joint.drags ? 'grab' : 'pointer') : ring >= 0 ? 'grab' : at && this.places ? 'crosshair' : '')
    return joint !== null || ring >= 0
  }

  private press(e: PointerEvent): boolean {
    if (!this.shown || this.asleep || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return false
    const joint = this.jointAt(e.clientX, e.clientY)
    if (!joint) return this.pressRing(e)
    if (!joint.drags) return false
    // It moves in the plane across the line of sight, held by the spot it was
    // taken at rather than jumping under the pointer.
    const facing = this.rayAt(e.clientX, e.clientY).direction
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(facing, new THREE.Vector3(...joint.at))
    const point = (x: number, y: number) => this.rayAt(x, y).intersectPlane(plane, new THREE.Vector3())
    const first = point(e.clientX, e.clientY)
    if (!first) return false
    const grab = new THREE.Vector3(...joint.at).sub(first)
    this.follow(
      e,
      (phase, x, y) => {
        const p = point(x, y)?.add(grab) ?? new THREE.Vector3(...joint.at)
        this.onDrag?.(joint.id, phase, [p.x, p.y, p.z], x, y)
      },
      // The viewport gives no click for a press taken from it, so a joint
      // pressed and let go in place is handed on as one here.
      () => this.onClick?.(joint.id, e.clientX, e.clientY),
    )
    return true
  }

  private pressRing(e: PointerEvent): boolean {
    const k = this.ringAt(e.clientX, e.clientY)
    if (!this.rings || k < 0) return false
    const { pivot, at, axes } = this.rings
    const axis = axes[k], n = new THREE.Vector3(...axis), centre = new THREE.Vector3(...at)
    const facing = this.rayAt(e.clientX, e.clientY).direction
    const round = Math.abs(n.dot(facing)) > 0.3
    let angleAt: (x: number, y: number) => number | null
    if (round) {
      // Round the ring, as the pointer goes round its middle.
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, centre)
      const { u, v } = this.across(axis)
      angleAt = (x, y) => {
        const p = this.rayAt(x, y).intersectPlane(plane, new THREE.Vector3())?.sub(centre)
        return p ? Math.atan2(p.dot(v), p.dot(u)) : null
      }
    } else {
      // Seen from its edge there is no going round it: along it instead, the
      // near side of the ring under the pointer.
      const way = n.clone().cross(facing.clone().negate()).normalize().multiplyScalar(this.across(axis).r)
      const a = this.toScreen(at), b = this.toScreen([at[0] + way.x, at[1] + way.y, at[2] + way.z])
      const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy || 1
      angleAt = (x, y) => (x * dx + y * dy) / length2
    }
    let last = angleAt(e.clientX, e.clientY) ?? 0, total = 0
    this.follow(e, (phase, x, y) => {
      const now = angleAt(x, y)
      if (now !== null) {
        // More than half a turn between two frames is the count starting over.
        total += round ? Math.atan2(Math.sin(now - last), Math.cos(now - last)) : now - last
        last = now
      }
      this.onTurn?.(pivot, axis, phase, total)
    })
    return true
  }

  /** Follow a press until it is let go: `tell` once it has become a drag,
   *  `click` when it never does. */
  private follow(e: PointerEvent, tell: (phase: Phase, x: number, y: number) => void, click?: () => void): void {
    let latest = { x: e.clientX, y: e.clientY }, frame = 0, going = false
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return
      if (!going) {
        // As far as the viewport lets a click wander.
        if (Math.abs(m.clientX - e.clientX) + Math.abs(m.clientY - e.clientY) <= 6) return
        going = true
        tell('start', e.clientX, e.clientY)
        this.host.setCursor('grabbing')
      }
      latest = { x: m.clientX, y: m.clientY }
      // One pose a frame: a pointer reports faster than a model bends.
      frame ||= requestAnimationFrame(() => {
        frame = 0
        tell('move', latest.x, latest.y)
      })
    }
    const stop = (phase: 'end' | 'cancel') => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key, true)
      if (frame) cancelAnimationFrame(frame)
      const last = frame !== 0
      frame = 0
      this.stopDrag = null
      if (going) {
        if (last && phase === 'end') tell('move', latest.x, latest.y)
        tell(phase, latest.x, latest.y)
        this.host.setCursor('')
      } else if (phase === 'end') click?.()
      this.host.requestHover()
    }
    const up = (u: PointerEvent) => {
      if (u.pointerId === e.pointerId) stop('end')
    }
    const cancel = () => stop('cancel')
    // Escape puts it back where it was, and does nothing else.
    const key = (k: KeyboardEvent) => {
      if (k.key !== 'Escape') return
      k.stopPropagation()
      cancel()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key, true)
    this.stopDrag = cancel
  }

  private dropMesh(): void {
    if (this.mesh) {
      this.group.remove(this.mesh)
      this.mesh.geometry.dispose()
      this.materials.forEach((m) => m.dispose())
    }
    this.mesh = null
    this.materials = []
    this.bvh = null
  }

  private dispose(): void {
    this.stopDrag?.()
    this.dropMesh()
    clear(this.skeleton)
    clear(this.hoops)
    clear(this.marks)
    this.host.partGroup.remove(this.group)
  }
}

function treeOf(positions: Float32Array, indices: Uint32Array): MeshBVH {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  g.setIndex(new THREE.BufferAttribute(indices, 1))
  return new MeshBVH(g, INDIRECT)
}

function clear(group: THREE.Group): void {
  for (const child of [...group.children]) {
    group.remove(child)
    child.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      ;(m.material as THREE.Material | undefined)?.dispose()
    })
  }
}

const scenes = new WeakMap<SceneManager, RigScene>()

export function rigSceneOf(scene: SceneManager | null): RigScene | null {
  if (!scene) return null
  let s = scenes.get(scene)
  if (!s) scenes.set(scene, (s = new RigScene(scene)))
  return s
}
