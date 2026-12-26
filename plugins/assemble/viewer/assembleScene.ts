// SPDX-License-Identifier: AGPL-3.0-only
// The Assemble workspace in the viewport: the pieces in the scan's place,
// each in its painted colours or a colour of its own, drawn apart as far as
// asked; and the cut in hand over the selected piece — the plane and the
// outline of its face, or the ring and the cap that will close it — with
// the connectors placed on it. Clicks are handed to the workspace with what
// lies under them.

import * as THREE from 'three'
import { MeshBVH, type MeshBVHOptions } from 'three-mesh-bvh'

/** The option the typings leave out, as src/viewer/bvh.ts gives it. */
const INDIRECT = { indirect: true } as MeshBVHOptions
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { SceneLayer, SceneLayerHost } from '../../../src/viewer/sceneLayers'
import type { Rigid } from '../../../src/core/deviation/rigid'
import { applyFinish } from '../../../src/viewer/viewThemes'
import { facePoint, type CutFace } from '../core/cutFace'
import type { JointRing, JointRoom } from '../core/flexJoint'
import { surfaceCentre } from '../core/pieceMesh'
import { DOWEL_TINT, PIECE_TINTS, type Piece } from '../state/assembleStore'

interface Drawn {
  piece: Piece
  mesh: THREE.Mesh
  materials: THREE.MeshStandardMaterial[]
  /** Drawn triangle to the piece's own — the drawing sorts them by colour. */
  order: Uint32Array
  centre: Vec3
  bvh: MeshBVH | null
}

/** A hit on a piece: which, where, and the triangle by the piece's count. */
export interface PieceHit {
  id: number
  point: Vec3
  triangle: number
}

/** The cut in hand as drawn. */
export interface CutPreview {
  kind: 'plane' | 'ring'
  /** The plane's middle and direction, and how large to draw it. */
  plane: { origin: Vec3; normal: Vec3; size: number } | null
  face: CutFace | null
  /** The ring drawn so far, as points; and whether it is closed. */
  ring: Float32Array | null
  ringClosed: boolean
  /** The way it would be closed, as points, while it is not. */
  back: Float32Array | null
  /** The stops clicked, as points. */
  stops: Float32Array | null
  /** The cap, as triangles over the ring's points. */
  cap: number[] | null
  connectors: { point: Vec3; ok: boolean }[]
  connector: { shape: 'round' | 'square'; size: number; depth: number; axis: Vec3 } | null
  /** The two rings of a flexible joint, or none. */
  rings: JointRing[]
  /** What that joint needs of the cut's face, or null for none. */
  room: JointRoom | null
  /** Which way that joint swings, and how far each way, degrees: about `at`,
   *  from `x` towards `y` and back. */
  swing: { at: Vec3; x: Vec3; y: Vec3; bend: number; length: number } | null
  /** The way the cut's + side lies, from the middle of its face. */
  arrow: { origin: Vec3; normal: Vec3; length: number } | null
}

const PLANE_COLOUR = '#f97316'
const RING_COLOUR = '#ff8a00'
const OK_COLOUR = '#22c55e'
const BAD_COLOUR = '#ef4444'
const ARROW_COLOUR = '#f8fafc'
const SWING_COLOUR = '#38bdf8'

export class AssembleScene {
  private host: SceneLayerHost
  private removeLayer: () => void
  private group = new THREE.Group()
  /** The cut in hand: moved with the selected piece. */
  private preview = new THREE.Group()
  private drawn = new Map<number, Drawn>()
  private shown = false
  private selected: number | null = null
  private ghost = false
  private seeThrough = false
  private explode = 0
  private allCentre: Vec3 = [0, 0, 0]
  private radius = 1
  /** The middle of the box round the pieces, not drawn apart. */
  private middle = new THREE.Vector3()
  private reach = new THREE.Sphere()
  private palette: readonly string[] | null = null
  private bare = '#8b9099'
  /** A click on the viewport, while the workspace is on screen: true when
   *  it was taken. */
  onClick: ((x: number, y: number) => boolean) | null = null
  /** The pointer over the viewport, for the cursor. */
  wantsCrosshair = false
  /** A datum alignment moved the scan: the pieces move with it. */
  onPartMoved: ((t: Rigid) => void) | null = null

  constructor(scene: SceneManager) {
    this.host = scene.layerHost()
    this.group.name = 'assemble-pieces'
    this.preview.name = 'assemble-cut'
    this.host.partGroup.add(this.group)
    this.host.partGroup.add(this.preview)
    this.removeLayer = scene.addLayer(this.layer())
  }

  private layer(): SceneLayer {
    return {
      order: 20,
      covers: true,
      click: (x, y) => (this.shown && this.onClick ? this.onClick(x, y) : false),
      hover: (at) => {
        if (!this.shown) return false
        this.host.setCursor(at && this.wantsCrosshair ? 'crosshair' : '')
        return false
      },
      themeChanged: (theme) => {
        for (const d of this.drawn.values()) for (const m of d.materials) applyFinish(m, theme)
      },
      partMoved: (t) => this.onPartMoved?.(t),
      navTargets: () => (this.shown ? [this.group] : []),
      // Scaled up or drawn apart they stand out past the scan.
      reach: () => {
        if (!this.shown || this.drawn.size === 0) return null
        this.reach.set(this.middle, this.radius * (1 + this.explode))
        return this.reach.applyMatrix4(this.host.partGroup.matrixWorld)
      },
      frameBox: () => (this.shown && this.drawn.size > 0 ? new THREE.Box3().setFromObject(this.group) : null),
      dispose: () => this.dispose(),
    }
  }

  setShown(shown: boolean): void {
    this.shown = shown
    this.group.visible = shown
    this.preview.visible = shown
    if (!shown) this.host.setCursor('')
    this.host.invalidate()
  }

  /** The pieces to draw, in their colours: `palette` the painted colours by
   *  label, null for an unpainted model. */
  setPieces(pieces: readonly Piece[], palette: readonly string[] | null, bare: string): void {
    const colours = palette !== this.palette || bare !== this.bare
    this.palette = palette
    this.bare = bare
    const keep = new Set(pieces.map((p) => p.id))
    for (const [id, d] of this.drawn) {
      if (!keep.has(id) || d.piece.mesh !== pieces.find((p) => p.id === id)!.mesh || colours) {
        this.drop(d)
        this.drawn.delete(id)
      }
    }
    for (const p of pieces) {
      const d = this.drawn.get(p.id)
      if (d) d.piece = p
      else this.drawn.set(p.id, this.build(p))
    }
    // Drawn apart from the middle of them all.
    let sx = 0, sy = 0, sz = 0
    const box = new THREE.Box3()
    for (const d of this.drawn.values()) {
      sx += d.centre[0]
      sy += d.centre[1]
      sz += d.centre[2]
      d.mesh.geometry.computeBoundingBox()
      box.union(d.mesh.geometry.boundingBox!)
    }
    const n = Math.max(1, this.drawn.size)
    this.allCentre = [sx / n, sy / n, sz / n]
    this.radius = Math.max(1e-6, box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length() / 2)
    if (!box.isEmpty()) box.getCenter(this.middle)
    this.place()
    this.styles()
    this.host.invalidate()
  }

  private build(piece: Piece): Drawn {
    const { positions, indices, labels } = piece.mesh
    const n = indices.length / 3
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const order = new Uint32Array(n)
    const materials: THREE.MeshStandardMaterial[] = []
    const make = (hex: string) => {
      const m = new THREE.MeshStandardMaterial({ color: hex, flatShading: true, side: THREE.DoubleSide })
      applyFinish(m, this.host.theme())
      return m
    }
    if (labels && this.palette) {
      // Sorted by colour, a draw each.
      const counts = new Uint32Array(this.palette.length + 2)
      for (let t = 0; t < n; t++) counts[Math.min(labels[t], this.palette.length) + 1]++
      for (let k = 1; k < counts.length; k++) counts[k] += counts[k - 1]
      const start = counts.slice()
      for (let t = 0; t < n; t++) order[start[Math.min(labels[t], this.palette.length)]++] = t
      const idx = new Uint32Array(n * 3)
      for (let i = 0; i < n; i++) idx.set(indices.subarray(order[i] * 3, order[i] * 3 + 3), i * 3)
      geometry.setIndex(new THREE.BufferAttribute(idx, 1))
      for (let k = 0; k <= this.palette.length; k++) {
        const count = counts[k + 1] - counts[k]
        if (count > 0) geometry.addGroup(counts[k] * 3, count * 3, k)
        materials.push(make(k === 0 ? this.bare : this.palette[k - 1]))
      }
    } else {
      for (let t = 0; t < n; t++) order[t] = t
      geometry.setIndex(new THREE.BufferAttribute(indices, 1))
      materials.push(make(piece.dowel ? DOWEL_TINT : PIECE_TINTS[piece.tint % PIECE_TINTS.length]))
    }
    const mesh = new THREE.Mesh(geometry, materials.length === 1 ? materials[0] : materials)
    mesh.name = `assemble-piece-${piece.id}`
    this.group.add(mesh)
    return { piece, mesh, materials, order, centre: surfaceCentre(positions, indices), bvh: null }
  }

  private drop(d: Drawn): void {
    this.group.remove(d.mesh)
    d.mesh.geometry.dispose()
    for (const m of d.materials) m.dispose()
  }

  /** How far the pieces are drawn apart, 0 to 1. */
  setExplode(v: number): void {
    this.explode = v
    this.place()
    this.host.invalidate()
  }

  /** Where a piece is drawn: pushed out from the middle of them all. */
  offsetOf(id: number): Vec3 {
    const d = this.drawn.get(id)
    if (!d || this.explode === 0) return [0, 0, 0]
    const dir: Vec3 = [d.centre[0] - this.allCentre[0], d.centre[1] - this.allCentre[1], d.centre[2] - this.allCentre[2]]
    const len = Math.hypot(dir[0], dir[1], dir[2])
    if (len < 1e-9) return [0, 0, 0]
    const k = (this.explode * this.radius * 0.8) / len
    return [dir[0] * k, dir[1] * k, dir[2] * k]
  }

  private place(): void {
    for (const [id, d] of this.drawn) d.mesh.position.set(...this.offsetOf(id))
    const o = this.selected === null ? [0, 0, 0] : this.offsetOf(this.selected)
    this.preview.position.set(o[0], o[1], o[2])
  }

  /** The piece in hand, and how the rest are drawn: faint while a cut is
   *  being drawn on it, and the piece itself see-through while connectors
   *  are being placed inside it. */
  setFocus(selected: number | null, ghostOthers: boolean, seeThrough: boolean): void {
    this.selected = selected
    this.ghost = ghostOthers
    this.seeThrough = seeThrough
    this.place()
    this.styles()
    this.host.invalidate()
  }

  private styles(): void {
    for (const [id, d] of this.drawn) {
      const mine = id === this.selected
      const opacity = mine ? (this.seeThrough ? 0.35 : 1) : this.ghost ? 0.15 : 1
      for (const m of d.materials) {
        m.transparent = opacity < 1
        m.opacity = opacity
        m.depthWrite = opacity === 1
        m.emissive.set(mine && !this.ghost && this.drawn.size > 1 ? '#9a3412' : '#000000')
        m.emissiveIntensity = 0.25
        m.needsUpdate = true
      }
      d.mesh.renderOrder = opacity < 1 ? 1 : 0
    }
  }

  /** The ray through a client point, in the scan's frame. */
  private rayAt(x: number, y: number): THREE.Ray {
    this.host.setPickRay(x, y)
    const inv = new THREE.Matrix4().copy(this.host.partGroup.matrixWorld).invert()
    return this.host.raycaster.ray.clone().applyMatrix4(inv)
  }

  /** The nearest piece under a client point — of those drawn solid, or only
   *  `only` when given. */
  pick(x: number, y: number, only: number | null = null): PieceHit | null {
    const ray = this.rayAt(x, y)
    let best: PieceHit | null = null
    let bestDistance = Infinity
    for (const [id, d] of this.drawn) {
      if (only !== null && id !== only) continue
      if (only === null && this.ghost && id !== this.selected) continue
      // Indirect: the tree sorts a list of its own, never the index, which
      // holds the colours' runs.
      d.bvh ??= new MeshBVH(d.mesh.geometry, INDIRECT)
      const o = this.offsetOf(id)
      const local = ray.clone()
      local.origin.sub(new THREE.Vector3(o[0], o[1], o[2]))
      const hit = d.bvh.raycastFirst(local, THREE.DoubleSide)
      if (!hit || hit.distance >= bestDistance || hit.faceIndex == null) continue
      bestDistance = hit.distance
      best = { id, point: [hit.point.x, hit.point.y, hit.point.z], triangle: d.order[hit.faceIndex] }
    }
    return best
  }

  /** Where the ray through a client point meets a plane, in the selected
   *  piece's frame — its drawn offset taken off. */
  onPlane(x: number, y: number, origin: Vec3, normal: Vec3): Vec3 | null {
    const ray = this.rayAt(x, y)
    const o = this.selected === null ? [0, 0, 0] : this.offsetOf(this.selected)
    ray.origin.sub(new THREE.Vector3(o[0], o[1], o[2]))
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...normal), new THREE.Vector3(...origin))
    const at = ray.intersectPlane(plane, new THREE.Vector3())
    return at ? [at.x, at.y, at.z] : null
  }

  /** A point of the selected piece on screen, in client pixels. */
  toScreen(p: Vec3): { x: number; y: number } {
    const o = this.selected === null ? [0, 0, 0] : this.offsetOf(this.selected)
    const v = new THREE.Vector3(p[0] + o[0], p[1] + o[1], p[2] + o[2]).applyMatrix4(this.host.partGroup.matrixWorld)
    v.project(this.host.camera())
    const r = this.host.canvasRect()
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }

  /** Draw the cut in hand, or none. */
  setPreview(p: CutPreview | null): void {
    for (const child of [...this.preview.children]) {
      this.preview.remove(child)
      disposeTree(child)
    }
    if (p) this.drawPreview(p)
    this.host.invalidate()
  }

  private drawPreview(p: CutPreview): void {
    const over = (m: THREE.Material) => {
      m.depthTest = false
      m.transparent = true
      return m
    }
    if (p.plane) {
      const { origin, normal, size } = p.plane
      const quad = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({ color: PLANE_COLOUR, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
      )
      quad.position.set(...origin)
      quad.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...normal))
      quad.renderOrder = 3
      this.preview.add(quad)
    }
    if (p.face) {
      const pts: number[] = []
      for (const loop of p.face.loops) {
        const m = loop.length / 2
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m
          pts.push(...facePoint(p.face, loop[i * 2], loop[i * 2 + 1]), ...facePoint(p.face, loop[j * 2], loop[j * 2 + 1]))
        }
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
      const lines = new THREE.LineSegments(g, over(new THREE.LineBasicMaterial({ color: p.kind === 'plane' ? PLANE_COLOUR : RING_COLOUR })))
      lines.renderOrder = 6
      this.preview.add(lines)
    }
    if (p.ring && p.ring.length >= 6) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(p.ring, 3))
      const line = p.ringClosed
        ? new THREE.LineLoop(g, over(new THREE.LineBasicMaterial({ color: RING_COLOUR })))
        : new THREE.Line(g, over(new THREE.LineBasicMaterial({ color: RING_COLOUR })))
      line.renderOrder = 6
      this.preview.add(line)
    }
    if (p.back && p.back.length >= 6) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(p.back, 3))
      const line = new THREE.Line(g, over(new THREE.LineBasicMaterial({ color: RING_COLOUR, opacity: 0.45 })))
      line.renderOrder = 6
      this.preview.add(line)
    }
    if (p.stops && p.stops.length > 0) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(p.stops, 3))
      const dots = new THREE.Points(g, over(new THREE.PointsMaterial({ color: RING_COLOUR, size: 9, sizeAttenuation: false })))
      dots.renderOrder = 7
      this.preview.add(dots)
    }
    if (p.cap && p.ring) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(p.ring, 3))
      g.setIndex(p.cap)
      const cap = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: RING_COLOUR, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }))
      cap.renderOrder = 3
      this.preview.add(cap)
    }
    if (p.arrow) {
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(...p.arrow.normal), new THREE.Vector3(...p.arrow.origin), p.arrow.length, ARROW_COLOUR, p.arrow.length * 0.3, p.arrow.length * 0.15)
      arrow.traverse((x) => {
        const m = (x as THREE.Mesh).material as THREE.Material | undefined
        if (m) over(m)
        x.renderOrder = 9
      })
      this.preview.add(arrow)
    }
    if (p.room) {
      // Its ends joined round, and each marked by whether the face reaches it.
      const [right, left, top, bottom] = p.room.corners
      const round = [right, top, left, bottom]
      const colour = p.room.fits ? OK_COLOUR : BAD_COLOUR
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(round.flatMap((c) => c.at), 3))
      const edge = new THREE.LineLoop(g, over(new THREE.LineBasicMaterial({ color: colour })))
      edge.renderOrder = 9
      this.preview.add(edge)
      const inner = new THREE.BufferGeometry()
      inner.setAttribute('position', new THREE.Float32BufferAttribute(round.flatMap((c) => c.at), 3))
      inner.setIndex([0, 1, 2, 0, 2, 3])
      const fill = new THREE.Mesh(inner, over(new THREE.MeshBasicMaterial({ color: colour, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })))
      fill.renderOrder = 7
      this.preview.add(fill)
      for (const ok of [true, false]) {
        const ends = round.filter((c) => c.ok === ok)
        if (ends.length === 0) continue
        const e = new THREE.BufferGeometry()
        e.setAttribute('position', new THREE.Float32BufferAttribute(ends.flatMap((c) => c.at), 3))
        const dots = new THREE.Points(e, over(new THREE.PointsMaterial({ color: ok ? OK_COLOUR : BAD_COLOUR, size: 9, sizeAttenuation: false })))
        dots.renderOrder = 10
        this.preview.add(dots)
      }
    }
    if (p.swing) {
      // A fan from the line it swings about: as far as it goes each way.
      const { at, x, y, bend, length } = p.swing
      const steps = 24
      const pts: number[] = [...at]
      for (let i = 0; i <= steps; i++) {
        const a = ((bend * Math.PI) / 180) * ((2 * i) / steps - 1)
        for (let k = 0; k < 3; k++) pts.push(at[k] + length * (Math.cos(a) * x[k] + Math.sin(a) * y[k]))
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
      const edge = new THREE.LineLoop(g, over(new THREE.LineBasicMaterial({ color: SWING_COLOUR })))
      edge.renderOrder = 9
      this.preview.add(edge)
      const inner = new THREE.BufferGeometry()
      inner.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
      inner.setIndex(Array.from({ length: steps }, (_, i) => [0, i + 1, i + 2]).flat())
      const fan = new THREE.Mesh(inner, over(new THREE.MeshBasicMaterial({ color: SWING_COLOUR, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })))
      fan.renderOrder = 7
      this.preview.add(fan)
    }
    for (const ring of p.rings) {
      const paint = over(new THREE.MeshBasicMaterial({ color: p.room?.fits === false ? BAD_COLOUR : OK_COLOUR, opacity: 0.55 }))
      const part = new THREE.Group()
      if (ring.rod) {
        const [near, far] = ring.rod
        const ends = near === 0 ? [[2 * far, 0]] : [[far - near, (near + far) / 2], [far - near, -(near + far) / 2]]
        for (const [length, z] of ends) {
          const m = new THREE.Mesh(new THREE.CylinderGeometry(ring.r, ring.r, length, 32).rotateX(Math.PI / 2), paint)
          m.position.z = z
          part.add(m)
        }
      } else part.add(new THREE.Mesh(new THREE.TorusGeometry(ring.R, ring.r, 16, 48), paint))
      for (const m of part.children) m.renderOrder = 8
      part.position.set(...ring.at)
      part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...ring.axis))
      this.preview.add(part)
    }
    if (p.connector) {
      const { shape, size, depth, axis } = p.connector
      const geometry =
        shape === 'round' ? new THREE.CylinderGeometry(size / 2, size / 2, 2 * depth, 32) : new THREE.BoxGeometry(size, 2 * depth, size)
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...axis))
      for (const c of p.connectors) {
        const m = new THREE.Mesh(geometry, over(new THREE.MeshBasicMaterial({ color: c.ok ? OK_COLOUR : BAD_COLOUR, opacity: 0.75 })))
        m.position.set(...c.point)
        m.quaternion.copy(turn)
        m.renderOrder = 8
        this.preview.add(m)
      }
    }
  }

  dispose(): void {
    for (const d of this.drawn.values()) this.drop(d)
    this.drawn.clear()
    this.setPreview(null)
    this.host.partGroup.remove(this.group)
    this.host.partGroup.remove(this.preview)
  }

  /** Take the layer out of the viewport. */
  remove(): void {
    this.removeLayer()
  }
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh
    // A geometry is shared by every connector's mesh: dispose is safe to
    // call more than once.
    m.geometry?.dispose()
    const mat = m.material
    if (Array.isArray(mat)) mat.forEach((k) => k.dispose())
    else mat?.dispose()
  })
}

const scenes = new WeakMap<SceneManager, AssembleScene>()

export function assembleSceneOf(scene: SceneManager): AssembleScene
export function assembleSceneOf(scene: SceneManager | null): AssembleScene | null
export function assembleSceneOf(scene: SceneManager | null): AssembleScene | null {
  if (!scene) return null
  let s = scenes.get(scene)
  if (!s) {
    s = new AssembleScene(scene)
    scenes.set(scene, s)
  }
  return s
}
