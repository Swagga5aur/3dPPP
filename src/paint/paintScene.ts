// SPDX-License-Identifier: AGPL-3.0-only
// The colours painted on the scan — by Colourise, or the areas another
// workspace has painted for a use of its own — drawn over it in the viewport, the fine
// brush that paints them, the fill a click on the scan runs, and the part
// under the cursor, shown before a click paints it (core/seams.ts).
//
// The painted pieces are a mesh of their own laid on the scan's surface — the
// scan's triangles are never cut, since every other workspace measures them —
// in the scan's frame, pulled a hair towards the camera so they win the depth
// test against the surface they lie on. It is drawn in chunks of the scan's
// triangles, so that a dab rebuilds the few chunks it touched, not the lot.
//
// The brush is a ball on the surface (core/trianglePaint.ts). A press on the
// scan starts a stroke; the moves that follow are followed here until the
// button comes up, with a dab every few tenths of the brush along the way so
// a quick stroke leaves no gaps.

import * as THREE from 'three'
import type { Vec3 } from '../core/types'
import type { PickHit, SceneManager } from '../viewer/SceneManager'
import type { SceneLayer, SceneLayerHost } from '../viewer/sceneLayers'
import { setSurfaceOpacity } from '../viewer/surfaceModes'
import { applyFinish } from '../viewer/viewThemes'
import type { Hex } from './palette'
import { buildPieces, vertexNormals, type TrianglePaint } from './trianglePaint'
import { SeamField } from './seams'
import { alikeParts, partShape, partShapes, type PartShape } from './partShapes'
import { HoldPress } from './holdPress'

/** The scan's triangles drawn as one mesh of pieces. */
const CHUNK = 4096
/** Dabs along a stroke this far apart, as a share of the brush's radius. */
const DAB_STEP = 0.4
/** Pieces are cut down to this share of the brush's radius. */
const FINEST = 1 / 12
/** A mark on the model — a pair's, a colour spot's, a wall's dot — drawn
 *  this many pixels across on screen, from a cell this many across. */
const MARK_PIXELS = 22
const MARK_CELL = 64

/** One mark into its cell at (x, y): a disc in its colour ringed in white
 *  with its label in it, as the picture shows a pair's — or, with no
 *  label, a small square, a wall's dot. */
function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, colour: string, label: string | null): void {
  const mid = MARK_CELL / 2
  ctx.save()
  ctx.translate(x, y)
  if (label === null) {
    ctx.fillStyle = colour
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
    ctx.lineWidth = 4
    ctx.strokeRect(mid - 13, mid - 13, 26, 26)
    ctx.fillRect(mid - 13, mid - 13, 26, 26)
  } else {
    ctx.beginPath()
    ctx.arc(mid, mid, mid - 4, 0, Math.PI * 2)
    ctx.fillStyle = colour
    ctx.fill()
    ctx.lineWidth = 5
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    // i18n-ok: a CSS font, not words
    ctx.font = `bold ${label.length > 2 ? 22 : 28}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)'
    ctx.shadowBlur = 4
    ctx.fillText(label, mid, mid + 1)
  }
  ctx.restore()
}

export interface BrushSettings {
  radius: number
  /** The label the brush lays down. */
  label: number
  /** The colour in hand, for the ring. */
  colour: Hex
  /** The brush takes colour off; the right button and Alt do too. */
  erase: boolean
}

export interface FillSettings {
  /** The label the fill lays down; 0 takes the colour off. */
  label: number
  /** Degrees: the fill goes no further across a sharper edge. Null for no
   *  limit. */
  maxAngle: number | null
}

export interface PartSettings {
  /** The label the part takes; 0 takes the colour off. */
  label: number
  /** Grooves tighter than this are seams between parts. */
  radius: number
  /** The colour the part under the cursor is shown in. */
  colour: Hex
  /** Pockets — stretches the part closes round, up to this share of its
   *  triangles — are offered to fold into it before it is painted; null
   *  paints the part as found. */
  pocketShare: number | null
  /** Parts shaped like the one clicked — within this tolerance, a share
   *  (core/partShapes.ts) — are found and offered to paint with it; null
   *  paints the part alone. */
  alike: number | null
}

/** A part clicked, waiting with the parts shaped like it: each to be
 *  painted with it or not, chosen by clicking them. */
interface AlikeChoice {
  /** The part clicked, and the parts of the model it is most of. */
  example: number[]
  own: Set<number>
  /** The model's parts found alike or clicked, by their number. */
  found: number[]
  chosen: boolean[]
  label: number
}

/** A part clicked that has pockets, waiting for what becomes of them: each
 *  folded into the part or kept apart, chosen in the panel or by clicking
 *  them. */
interface PocketChoice {
  part: number[]
  pockets: number[][]
  collapse: boolean[]
  /** Each triangle's pocket, or −1. */
  pocketOf: Int32Array
  label: number
}

/** What a tool needs to know of the surface under the pointer. */
export type SurfaceHit = Pick<PickHit, 'point' | 'normal' | 'faceIndex' | 'weights'>

export class PaintScene {
  /** Finds the paint's surface under a client point, for a workspace that
   *  shows something in the scan's place; null picks the scan. */
  pick: ((x: number, y: number) => SurfaceHit | null) | null = null
  private host: SceneLayerHost
  private manager: SceneManager
  private removeLayer: () => void
  private group = new THREE.Group()
  private material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  })
  private chunks = new Map<number, THREE.Mesh>()
  private dirty = new Set<number>()
  private paint: TrianglePaint | null = null
  private normals: Float32Array | null = null
  /** Each label's colour in the renderer's working space; index 0 unused. */
  private colours: Float32Array = new Float32Array(3)
  private brush: BrushSettings | null = null
  private fillWith: FillSettings | null = null
  private ring: THREE.LineLoop
  private stroke: { erase: boolean; last: Vec3 | null; changed: boolean } | null = null
  private shown = false
  /** Told after every stroke's dab that changed the colours. */
  onPainted: (() => void) | null = null
  /** Told as a stroke begins, and as it ends — whether it erased, and
   *  whether it changed anything. */
  onStroke: ((phase: 'start' | 'end', erased: boolean, changed: boolean) => void) | null = null
  /** Told after a fill that changed the colours — whether it erased. */
  onFilled: ((erased: boolean) => void) | null = null
  /** Told after a part was painted — whether it erased. */
  onParted: ((erased: boolean) => void) | null = null
  private partWith: PartSettings | null = null
  /** The seams of the paint's mesh, found once a part is first sought. */
  private seams: SeamField | null = null
  /** The part under the cursor, shown before it is clicked: its triangles,
   *  and a mask of them to tell a move within it. */
  private preview: { tris: number[]; mask: Uint8Array; mesh: THREE.Mesh } | null = null
  private previewMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  })
  /** Pockets kept apart from the part waiting to be painted: drawn in a
   *  colour of their own, to stand out from those folded in. */
  private keptMaterial = new THREE.MeshBasicMaterial({
    color: '#ff2d55',
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  })
  private kept: THREE.Mesh | null = null
  private pocketChoice: PocketChoice | null = null
  /** Told when a part with pockets waits for a choice — how many, and how
   *  many are folded in — and with null once it no longer waits. */
  onPockets: ((choice: { count: number; collapsed: number } | null) => void) | null = null
  private alikeChoice: AlikeChoice | null = null
  /** The model's parts and their shapes, for the radius and pockets they
   *  were found with. */
  private shaped: { key: string; parts: { of: Int32Array; count: number }; tris: number[][]; shapes: PartShape[] } | null = null
  /** Told when a part waits with those shaped like it — how many were
   *  found and how many are to be painted — and with null once none waits. */
  onAlike: ((choice: { count: number; chosen: number } | null) => void) | null = null

  /** The model's ends of the picture's pairs of points, each in its pair's
   *  colour, drawn over everything at a fixed size on screen. */
  private pairMarks: THREE.Points | null = null
  /** The marks hidden by hand (setMarksShown), apart from the workspace
   *  being off screen: hidden, they neither show nor answer the pointer. */
  private marksShown = true
  /** A click on the scan picks a pair's spot on the model, told here, rather
   *  than painting. */
  private pickSpot: ((at: Vec3) => void) | null = null
  /** A press held on the scan while spots are picked, told with its place
   *  there and on the page; null while holding does nothing. */
  private holdSpot: ((at: Vec3, x: number, y: number) => void) | null = null
  /** Told when a press told to holdSpot is over: where on the page it was let
   *  go, or null when it was given up. */
  onHoldEnd: ((at: { x: number; y: number } | null) => void) | null = null
  private hold = new HoldPress({
    open: (x, y) => {
      const hit = this.holdSpot && this.shown && this.paint ? this.pickAt(x, y) : null
      if (!hit) return false
      // The camera had the press till now: claimed, it lets go of it.
      this.host.claimDrag(true)
      this.holdSpot!([hit.point[0], hit.point[1], hit.point[2]], x, y)
      return true
    },
    close: (at) => {
      this.host.claimDrag(false)
      this.onHoldEnd?.(at)
    },
  })
  /** The marks drawn, where each lies, by its place in the list given. */
  private markSpots: { at: Vec3; index: number }[] = []
  private markHovered = -1
  /** Told which mark — by its place in the list given to setPairs — the
   *  pointer is over, and null once it is over none. */
  onMarkHover: ((index: number | null) => void) | null = null
  /** A pair's reach shown: its part, and where its colour spread. */
  private reach: THREE.Mesh[] = []
  private reachMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  })
  private reachSpreadMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  })
  /** The walls drawn by hand, over the scan. */
  private wallLine: THREE.Mesh | null = null
  private wallMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -12,
  })

  /** `coat`: the opacity the paint is drawn at, for one that lets what it
   *  lies on show through. */
  constructor(
    scene: SceneManager,
    owner: string,
    private coat = 1,
  ) {
    this.manager = scene
    this.host = scene.layerHost()
    this.group.name = `${owner}-paint`
    this.group.renderOrder = 2
    this.host.partGroup.add(this.group)
    const circle = new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i / 64) * 2 * Math.PI), Math.sin((i / 64) * 2 * Math.PI), 0)),
    )
    // Drawn over everything: the ring is where the brush is, whatever is
    // in front of it.
    this.ring = new THREE.LineLoop(circle, new THREE.LineBasicMaterial({ depthTest: false, transparent: true }))
    this.ring.renderOrder = 10
    this.ring.visible = false
    this.host.partGroup.add(this.ring)
    applyFinish(this.material, this.host.theme())
    if (coat < 1) setSurfaceOpacity(this.material, coat)
    this.removeLayer = scene.addLayer(this.layer())
  }

  /** The paint to draw, in a palette — or none. Drawn again whole. */
  setPaint(paint: TrianglePaint | null, palette: readonly Hex[]): void {
    if (paint !== this.paint) {
      this.paint = paint
      this.normals = paint ? vertexNormals(paint.vertexPositions(), paint.indices) : null
      this.seams = null
      this.shaped = null
      this.cancelAlike()
      this.cancelPockets()
      this.dropPreview()
    }
    const colours = new Float32Array((palette.length + 1) * 3)
    const c = new THREE.Color()
    palette.forEach((hex, i) => {
      c.setStyle(hex)
      colours.set([c.r, c.g, c.b], (i + 1) * 3)
    })
    this.colours = colours
    this.dropChunks()
    if (paint) for (let k = 0; k * CHUNK < paint.triangles; k++) this.dirty.add(k)
    this.host.invalidate()
  }

  /** Draw again the chunks these triangles are in. */
  repaint(tris: readonly number[]): void {
    for (const t of tris) this.dirty.add(Math.floor(t / CHUNK))
    if (tris.length > 0) this.host.invalidate()
  }

  /** Shown while the workspace is on screen. */
  setShown(shown: boolean): void {
    this.shown = shown
    this.group.visible = shown
    if (this.pairMarks) this.pairMarks.visible = shown && this.marksShown
    if (this.wallLine) this.wallLine.visible = shown
    for (const mesh of this.reach) mesh.visible = shown
    if (!shown) {
      this.hold.drop()
      this.ring.visible = false
      this.cancelAlike()
      this.cancelPockets()
      this.dropPreview()
    }
    this.host.invalidate()
  }

  /** The pairs', spots' and wall dots' marks on the model shown, or hidden. */
  setMarksShown(shown: boolean): void {
    if (shown === this.marksShown) return
    this.marksShown = shown
    if (this.pairMarks) this.pairMarks.visible = this.shown && shown
    if (!shown) this.hoverMark(null)
    this.host.invalidate()
  }

  /** The brush armed, or put away (null). */
  setBrush(brush: BrushSettings | null): void {
    this.brush = brush
    if (!brush) {
      this.ring.visible = false
      this.host.claimDrag(false)
    } else {
      ;(this.ring.material as THREE.LineBasicMaterial).color.setStyle(brush.erase ? '#ffffff' : brush.colour)
    }
    this.host.requestHover()
    this.host.invalidate()
  }

  /** The fill armed — a click on the scan fills from there — or put away. */
  setFill(fill: FillSettings | null): void {
    this.fillWith = fill
    if (!fill) this.host.setCursor('')
    this.host.requestHover()
  }

  /** The Part tool armed — the part under the cursor shown, a click paints
   *  it — or put away. The seams are found now, not on the first click. */
  setPart(part: PartSettings | null): void {
    const radiusChanged = part?.radius !== this.partWith?.radius || part?.pocketShare !== this.partWith?.pocketShare
    // Another colour in hand paints the part waiting with it.
    if (this.pocketChoice && part) this.pocketChoice.label = part.label
    if (this.alikeChoice && part) this.alikeChoice.label = part.label
    if (!part || radiusChanged) this.cancelPockets()
    if (!part || radiusChanged || part.alike === null) this.cancelAlike()
    const toleranceChanged = part?.alike !== this.partWith?.alike
    this.partWith = part
    // Another tolerance, with a part waiting: found again for it.
    if (this.alikeChoice && toleranceChanged) this.findAlike(this.alikeChoice.example)
    if (!part) {
      this.host.setCursor('')
      this.dropPreview()
    } else {
      this.seamsOf()?.curvature(part.radius)
      this.previewMaterial.color.setStyle(part.label === 0 ? '#ffffff' : part.colour)
      if (radiusChanged) this.dropPreview()
    }
    this.host.requestHover()
    this.host.invalidate()
  }

  /** The direction the view looks along, and its up, in the scan's frame —
   *  what a picture is thrown along (core/pictureMapping.ts). In
   *  perspective, the direction at the middle of the view. */
  viewFrame(): { dir: Vec3; up: Vec3 } {
    const camera = this.host.camera()
    camera.updateMatrixWorld()
    this.host.partGroup.updateMatrixWorld()
    const toScan = new THREE.Quaternion()
    this.host.partGroup.getWorldQuaternion(toScan).invert()
    const dir = camera.getWorldDirection(new THREE.Vector3()).applyQuaternion(toScan).normalize()
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion())).applyQuaternion(toScan).normalize()
    return { dir: [dir.x, dir.y, dir.z], up: [up.x, up.y, up.z] }
  }

  /** The pairs' spots on the model to draw, each in its colour (null for one
   *  not picked yet) and with its label — its number, as on the picture —
   *  or a plain square for none; a click's pick of a spot, or none; and
   *  what a press held there does, or nothing. */
  setPairs(
    spots: readonly (Vec3 | null)[],
    colours: readonly string[],
    pick: ((at: Vec3) => void) | null,
    labels: readonly (string | null)[] | null = null,
    hold: ((at: Vec3, x: number, y: number) => void) | null = null,
  ): void {
    this.pickSpot = pick
    this.holdSpot = hold
    if (!hold) this.hold.drop()
    if (!pick) this.host.setCursor('')
    if (this.pairMarks) {
      this.pairMarks.removeFromParent()
      this.pairMarks.geometry.dispose()
      ;(this.pairMarks.material as THREE.Material).dispose()
      this.pairMarks = null
    }
    const shown = spots.map((s, i) => ({ s, i })).filter((p): p is { s: Vec3; i: number } => p.s !== null)
    this.markSpots = shown.map(({ s, i }) => ({ at: s, index: i }))
    if (this.markHovered >= 0) {
      this.markHovered = -1
      this.onMarkHover?.(null)
    }
    if (shown.length > 0) {
      // Each mark drawn once into a sheet of cells — a numbered disc, or a
      // plain square for one with no label — and each point shows its
      // cell: the numbers stay one size on screen whatever the zoom, as a
      // sprite in this orthographic view would not.
      const grid = Math.ceil(Math.sqrt(shown.length))
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = grid * MARK_CELL
      const ctx = canvas.getContext('2d')!
      const xyz = new Float32Array(shown.length * 3)
      const cell = new Float32Array(shown.length * 2)
      shown.forEach(({ s, i }, k) => {
        xyz.set(s, k * 3)
        const cx = k % grid, cy = Math.floor(k / grid)
        cell.set([cx, cy], k * 2)
        drawMark(ctx, cx * MARK_CELL, cy * MARK_CELL, colours[i % colours.length], labels?.[i] ?? null)
      })
      const atlas = new THREE.CanvasTexture(canvas)
      atlas.colorSpace = THREE.SRGBColorSpace
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(xyz, 3))
      geometry.setAttribute('cell', new THREE.BufferAttribute(cell, 2))
      geometry.computeBoundingSphere()
      const material = new THREE.ShaderMaterial({
        uniforms: { atlas: { value: atlas }, grid: { value: grid }, size: { value: MARK_PIXELS * window.devicePixelRatio } },
        // i18n-ok: shader code, not words
        vertexShader: `
          attribute vec2 cell;
          varying vec2 vCell;
          uniform float size;
          void main() {
            vCell = cell;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = size;
          }`,
        // i18n-ok: shader code, not words
        fragmentShader: `
          uniform sampler2D atlas;
          uniform float grid;
          varying vec2 vCell;
          void main() {
            vec2 uv = vec2((vCell.x + gl_PointCoord.x) / grid, 1.0 - (vCell.y + gl_PointCoord.y) / grid);
            vec4 c = texture2D(atlas, uv);
            if (c.a < 0.05) discard;
            gl_FragColor = c;
            #include <colorspace_fragment>
          }`,
        depthTest: false,
        transparent: true,
      })
      material.addEventListener('dispose', () => atlas.dispose())
      const marks = new THREE.Points(geometry, material)
      marks.renderOrder = 11
      marks.raycast = () => {}
      marks.visible = this.shown && this.marksShown
      this.host.partGroup.add(marks)
      this.pairMarks = marks
    }
    this.host.requestHover()
    this.host.invalidate()
  }

  /** The walls drawn on the model, as the triangles they cover, in
   *  `colour`; none for no walls. */
  setWallLine(tris: readonly number[], colour: string): void {
    if (this.wallLine) {
      this.wallLine.removeFromParent()
      this.wallLine.geometry.dispose()
      this.wallLine = null
    }
    if (tris.length > 0 && this.paint) {
      this.wallMaterial.color.setStyle(colour)
      this.wallLine = this.overlay([...tris], this.wallMaterial)
      this.wallLine.renderOrder = 10
      this.wallLine.visible = this.shown
    }
    this.host.invalidate()
  }

  /** A pair's reach shown over the scan in `colour` — its part strongly,
   *  where its colour spread faintly — or none. */
  setReach(reach: { part: readonly number[]; spread: readonly number[]; colour: string } | null): void {
    for (const mesh of this.reach) {
      mesh.removeFromParent()
      mesh.geometry.dispose()
    }
    this.reach = []
    if (reach && this.paint) {
      this.reachMaterial.color.setStyle(reach.colour)
      this.reachSpreadMaterial.color.setStyle(reach.colour)
      if (reach.part.length > 0) this.reach.push(this.overlay(reach.part, this.reachMaterial))
      if (reach.spread.length > 0) this.reach.push(this.overlay(reach.spread, this.reachSpreadMaterial))
      for (const mesh of this.reach) mesh.visible = this.shown
    }
    this.host.invalidate()
  }

  /** The mark under the pointer at `at`, told when it changes: the nearest
   *  whose disc on screen the pointer is in. */
  private hoverMark(at: { x: number; y: number } | null): void {
    let best = -1
    if (at && this.shown && this.marksShown && this.markSpots.length > 0) {
      const rect = this.host.canvasRect()
      const camera = this.host.camera()
      camera.updateMatrixWorld()
      this.host.partGroup.updateMatrixWorld()
      const v = new THREE.Vector3()
      let bestD = (MARK_PIXELS / 2 + 2) ** 2
      for (const { at: p, index } of this.markSpots) {
        v.set(p[0], p[1], p[2]).applyMatrix4(this.host.partGroup.matrixWorld).project(camera)
        if (v.z < -1 || v.z > 1) continue
        const dx = rect.left + ((v.x + 1) / 2) * rect.width - at.x
        const dy = rect.top + ((1 - v.y) / 2) * rect.height - at.y
        const d = dx * dx + dy * dy
        if (d < bestD) [bestD, best] = [d, index]
      }
    }
    if (best === this.markHovered) return
    this.markHovered = best
    this.onMarkHover?.(best >= 0 ? best : null)
  }

  dispose(): void {
    this.removeLayer()
  }

  private pickAt(x: number, y: number): SurfaceHit | null {
    return this.pick ? this.pick(x, y) : this.host.pickScan(x, y)
  }

  private seamsOf(): SeamField | null {
    if (!this.paint) return null
    return (this.seams ??= new SeamField(this.paint.vertexPositions(), this.paint.indices))
  }

  private partArmed(): boolean {
    return this.partWith !== null && this.shown && this.paint !== null
  }

  /** Triangles drawn over the scan in a material, as a mesh of their own. */
  private overlay(tris: readonly number[], material: THREE.Material): THREE.Mesh {
    const paint = this.paint!
    const p = paint.vertexPositions()
    const idx = paint.indices
    const xyz = new Float32Array(tris.length * 9)
    tris.forEach((t, i) => {
      for (let c = 0; c < 3; c++) {
        const v = idx[t * 3 + c] * 3
        xyz[i * 9 + c * 3] = p[v]
        xyz[i * 9 + c * 3 + 1] = p[v + 1]
        xyz[i * 9 + c * 3 + 2] = p[v + 2]
      }
    })
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(xyz, 3))
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 3
    mesh.raycast = () => {}
    this.host.partGroup.add(mesh)
    return mesh
  }

  /** These triangles shown as the part under the cursor. */
  private setPreview(tris: number[]): void {
    this.dropPreview()
    const mask = new Uint8Array(this.paint!.triangles)
    for (const t of tris) mask[t] = 1
    this.preview = { tris, mask, mesh: this.overlay(tris, this.previewMaterial) }
    this.host.invalidate()
  }

  /** The part triangle `tri` lies in, shown over the scan. */
  private showPart(tri: number): number[] {
    if (this.preview?.mask[tri]) return this.preview.tris
    this.setPreview(this.seamsOf()!.part(tri, this.partWith!.radius))
    return this.preview!.tris
  }

  private dropPreview(): void {
    if (!this.preview) return
    this.preview.mesh.removeFromParent()
    this.preview.mesh.geometry.dispose()
    this.preview = null
    this.host.invalidate()
  }

  /** Paint the part clicked — or, with pockets to fold in, show them and
   *  wait for what becomes of them. */
  private clickPart(tri: number): void {
    const part = this.showPart(tri)
    // As the parts it is matched against are: without its pockets.
    if (this.partWith!.alike !== null) {
      this.findAlike([...part])
      return
    }
    const share = this.partWith!.pocketShare
    const pockets = share === null ? [] : this.seamsOf()!.pockets(part, Math.max(1, Math.floor(share * part.length)))
    if (pockets.length === 0) {
      this.paintPart(part, this.partWith!.label)
      return
    }
    const pocketOf = new Int32Array(this.paint!.triangles).fill(-1)
    pockets.forEach((pocket, i) => {
      for (const t of pocket) pocketOf[t] = i
    })
    this.pocketChoice = { part, pockets, collapse: pockets.map(() => true), pocketOf, label: this.partWith!.label }
    this.showChoice()
  }

  private paintPart(tris: readonly number[], label: number): void {
    const changed = this.paint!.setTriangles(tris, label)
    this.repaint(changed)
    if (changed.length > 0) {
      this.onPainted?.()
      this.onParted?.(label === 0)
    }
  }

  /** The part waiting, with the pockets folded in, and those kept apart
   *  in their own colour. */
  private showChoice(): void {
    const c = this.pocketChoice
    if (!c) return
    const tris = [...c.part]
    const kept: number[] = []
    c.pockets.forEach((pocket, i) => {
      const to = c.collapse[i] ? tris : kept
      for (const t of pocket) to.push(t)
    })
    this.setPreview(tris)
    this.dropKept()
    if (kept.length > 0) this.kept = this.overlay(kept, this.keptMaterial)
    this.onPockets?.({ count: c.pockets.length, collapsed: c.collapse.filter(Boolean).length })
    this.host.invalidate()
  }

  /** The model's parts, as the grooves tell them, and each one's shape;
   *  found once for a radius. Pockets are not folded in: a claw touches only
   *  its paw and is a sliver of it, so it would be taken for one of the
   *  paw's pockets and vanish into it. */
  private shapedParts(): NonNullable<PaintScene['shaped']> {
    const { radius } = this.partWith!
    const key = `${radius}`
    if (this.shaped?.key === key) return this.shaped
    const field = this.seamsOf()!
    const parts = field.parts(radius)
    const tris: number[][] = Array.from({ length: parts.count }, () => [])
    for (let t = 0; t < parts.of.length; t++) tris[parts.of[t]].push(t)
    const paint = this.paint!
    this.shaped = { key, parts, tris, shapes: partShapes(paint.vertexPositions(), paint.indices, parts.of, parts.count) }
    return this.shaped
  }

  /** The parts shaped like `example`, shown waiting with it. */
  private findAlike(example: number[]): void {
    const paint = this.paint
    const tolerance = this.partWith?.alike
    if (!paint || tolerance === null || tolerance === undefined) return
    const { parts, tris, shapes } = this.shapedParts()
    // The model's parts the example is most of are it, not like it.
    const inside = new Map<number, number>()
    for (const t of example) inside.set(parts.of[t], (inside.get(parts.of[t]) ?? 0) + 1)
    const own = new Set([...inside].filter(([p, k]) => k * 2 >= tris[p].length).map(([p]) => p))
    // Measured as the parts it is matched against are, where it is one of
    // them: a click's part and the model's differ by a groove's few
    // triangles.
    const shape = own.size === 1 ? shapes[[...own][0]] : partShape(paint.vertexPositions(), paint.indices, example)
    const found = alikeParts(shape, shapes, tolerance, own).map((m) => m.part)
    this.alikeChoice = { example, own, found, chosen: found.map(() => true), label: this.partWith!.label }
    this.showAlike()
  }

  /** The part waiting and those chosen to go with it, and those found but
   *  left out in a colour of their own. */
  private showAlike(): void {
    const c = this.alikeChoice
    if (!c || !this.shaped) return
    const tris = [...c.example]
    const left: number[] = []
    c.found.forEach((p, i) => {
      const to = c.chosen[i] ? tris : left
      for (const t of this.shaped!.tris[p]) to.push(t)
    })
    this.setPreview(tris)
    this.dropKept()
    if (left.length > 0) this.kept = this.overlay(left, this.keptMaterial)
    this.onAlike?.({ count: c.found.length, chosen: c.chosen.filter(Boolean).length })
    this.host.invalidate()
  }

  /** A click while a part waits with those like it: a part found is
   *  painted with it or not; another part, not the one waiting, is added. */
  private clickAlike(tri: number): void {
    const c = this.alikeChoice
    if (!c || !this.shaped) return
    const p = this.shaped.parts.of[tri]
    if (c.own.has(p)) return
    const i = c.found.indexOf(p)
    if (i >= 0) c.chosen[i] = !c.chosen[i]
    else {
      c.found.push(p)
      c.chosen.push(true)
    }
    this.showAlike()
  }

  /** The part waiting painted with those chosen, or not painted at all. */
  resolveAlike(how: 'paint' | 'cancel'): void {
    const c = this.alikeChoice
    if (!c || !this.paint || !this.shaped) return
    if (how === 'paint') {
      const tris = [...c.example]
      c.found.forEach((p, i) => {
        if (c.chosen[i]) for (const t of this.shaped!.tris[p]) tris.push(t)
      })
      this.paintPart(tris, c.label)
    }
    this.cancelAlike()
  }

  private cancelAlike(): void {
    if (!this.alikeChoice) return
    this.alikeChoice = null
    this.dropKept()
    this.dropPreview()
    this.onAlike?.(null)
  }

  private dropKept(): void {
    if (!this.kept) return
    this.kept.removeFromParent()
    this.kept.geometry.dispose()
    this.kept = null
  }

  /** What becomes of the pockets of the part waiting: all folded in, all
   *  kept apart, as chosen pocket by pocket, or the part not painted. */
  resolvePockets(how: 'all' | 'none' | 'chosen' | 'cancel'): void {
    const c = this.pocketChoice
    if (!c || !this.paint) return
    if (how !== 'cancel') {
      const tris = [...c.part]
      c.pockets.forEach((pocket, i) => {
        if (how === 'all' || (how === 'chosen' && c.collapse[i])) for (const t of pocket) tris.push(t)
      })
      this.paintPart(tris, c.label)
    }
    this.cancelPockets()
  }

  private cancelPockets(): void {
    if (!this.pocketChoice) return
    this.pocketChoice = null
    this.dropKept()
    this.dropPreview()
    this.onPockets?.(null)
  }

  private armed(): boolean {
    return this.brush !== null && this.shown && this.paint !== null
  }

  private fillArmed(): boolean {
    return this.fillWith !== null && this.shown && this.paint !== null
  }

  private layer(): SceneLayer {
    return {
      order: 12,
      pointerDown: (e) => {
        // Followed, not taken: let go soon it is a click, dragged it turns
        // the view.
        if (this.holdSpot && this.shown && this.paint && e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) this.hold.begin(e)
        if (!this.armed() || (e.button !== 0 && e.button !== 2) || e.shiftKey || e.ctrlKey || e.metaKey) return false
        const hit = this.pickAt(e.clientX, e.clientY)
        if (!hit) return false
        this.stroke = { erase: this.brush!.erase || e.button === 2 || e.altKey, last: null, changed: false }
        this.onStroke?.('start', this.stroke.erase, false)
        this.dabTo(hit.point, hit.normal)
        window.addEventListener('pointermove', this.onMove)
        window.addEventListener('pointerup', this.onUp)
        window.addEventListener('pointercancel', this.onUp)
        return true
      },
      // The fill on a click — not a press — so a drag still turns the view.
      click: (x, y) => {
        if (this.hold.spent()) return true
        if (this.pickSpot && this.shown && this.paint) {
          const hit = this.pickAt(x, y)
          if (!hit) return false
          this.pickSpot([hit.point[0], hit.point[1], hit.point[2]])
          return true
        }
        if (this.partArmed()) {
          const hit = this.pickAt(x, y)
          if (!hit) return false
          // A part waiting with those shaped like it: a click takes one in
          // or leaves it out.
          if (this.alikeChoice) {
            this.clickAlike(hit.faceIndex)
            return true
          }
          // A part waiting: a click on a pocket folds it in or keeps it
          // apart; elsewhere it does nothing till the panel says.
          if (this.pocketChoice) {
            const i = this.pocketChoice.pocketOf[hit.faceIndex]
            if (i >= 0) {
              this.pocketChoice.collapse[i] = !this.pocketChoice.collapse[i]
              this.showChoice()
            }
            return true
          }
          this.clickPart(hit.faceIndex)
          return true
        }
        if (!this.fillArmed()) return false
        const hit = this.pickAt(x, y)
        if (!hit) return false
        const { label, maxAngle } = this.fillWith!
        const changed = this.paint!.fill(hit.faceIndex, hit.weights, label, maxAngle)
        this.repaint(changed)
        if (changed.length > 0) {
          this.onPainted?.()
          this.onFilled?.(label === 0)
        }
        return true
      },
      hover: (at) => {
        this.hoverMark(at)
        if (this.pickSpot && this.shown && this.paint) {
          this.host.setCursor(at && this.pickAt(at.x, at.y) ? 'crosshair' : '')
          return false
        }
        if (this.partArmed()) {
          const hit = at ? this.pickAt(at.x, at.y) : null
          if (this.alikeChoice) {
            const own = hit && this.shaped ? this.alikeChoice.own.has(this.shaped.parts.of[hit.faceIndex]) : true
            this.host.setCursor(own ? '' : 'pointer')
            return false
          }
          if (this.pocketChoice) {
            this.host.setCursor(hit && this.pocketChoice.pocketOf[hit.faceIndex] >= 0 ? 'pointer' : '')
            return false
          }
          this.host.setCursor(hit ? 'crosshair' : '')
          if (hit) this.showPart(hit.faceIndex)
          else this.dropPreview()
          return false
        }
        if (this.fillArmed()) {
          this.host.setCursor(at && this.pickAt(at.x, at.y) ? 'crosshair' : '')
          return false
        }
        if (!this.armed() || !at) {
          this.ring.visible = false
          if (this.brush) this.host.claimDrag(false)
          return false
        }
        const hit = this.pickAt(at.x, at.y)
        this.placeRing(hit?.point ?? null, hit?.normal ?? null)
        // The plain left-drag paints over the scan, and turns the view off it.
        this.host.claimDrag(hit !== null)
        return false
      },
      themeChanged: (theme) => applyFinish(this.material, theme),
      opacityChanged: (opacity) => setSurfaceOpacity(this.material, Math.min(opacity, this.coat)),
      // The paint lies on the part, and is cut with it.
      clippingChanged: (planes) => {
        for (const m of [this.material, this.previewMaterial]) {
          m.clippingPlanes = planes
          m.needsUpdate = true
        }
        this.host.invalidate()
      },
      // An alignment baked into the scan's vertices: the pieces are places
      // on its triangles, and are drawn again where they now lie.
      partMoved: () => {
        const mesh = this.manager.scanMesh()
        if (!this.paint || !mesh) return
        this.paint.setPositions(new Float32Array(mesh.positions))
        this.paint.prepare()
        this.normals = vertexNormals(this.paint.vertexPositions(), this.paint.indices)
        // The seams move with the part; the part shown is drawn where it was.
        this.seams = null
        this.shaped = null
        this.cancelAlike()
        this.cancelPockets()
        this.dropPreview()
        this.setReach(null)
        this.dropChunks()
        for (let k = 0; k * CHUNK < this.paint.triangles; k++) this.dirty.add(k)
      },
      scanReplaced: () => {
        this.hold.drop()
        this.endStroke()
        this.cancelAlike()
        this.cancelPockets()
        this.paint = null
        this.normals = null
        this.seams = null
        this.shaped = null
        this.dropPreview()
        this.setReach(null)
        this.dropChunks()
      },
      tick: () => this.build(),
      dispose: () => {
        this.endStroke()
        this.cancelAlike()
        this.cancelPockets()
        this.dropChunks()
        this.dropPreview()
        this.setPairs([], [], null)
        this.setWallLine([], '#ffffff')
        this.setReach(null)
        this.reachMaterial.dispose()
        this.reachSpreadMaterial.dispose()
        this.wallMaterial.dispose()
        this.previewMaterial.dispose()
        this.keptMaterial.dispose()
        this.group.removeFromParent()
        this.ring.removeFromParent()
        this.ring.geometry.dispose()
        ;(this.ring.material as THREE.Material).dispose()
        this.material.dispose()
      },
    }
  }

  private onMove = (e: PointerEvent): void => {
    if (!this.stroke) return
    const hit = this.pickAt(e.clientX, e.clientY)
    this.placeRing(hit?.point ?? null, hit?.normal ?? null)
    // Off the scan the stroke lifts, and does not bridge to where it lands.
    if (!hit) {
      this.stroke.last = null
      return
    }
    this.dabTo(hit.point, hit.normal)
  }

  private onUp = (): void => this.endStroke()

  private endStroke(): void {
    const stroke = this.stroke
    this.stroke = null
    if (stroke) this.onStroke?.('end', stroke.erase, stroke.changed)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    window.removeEventListener('pointercancel', this.onUp)
  }

  /** Dab from the stroke's last place to `to`, a step of the brush at a time. */
  private dabTo(to: Vec3, normal: Vec3): void {
    const brush = this.brush
    const paint = this.paint
    const stroke = this.stroke
    if (!brush || !paint || !stroke) return
    const from = stroke.last ?? to
    const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
    const steps = Math.max(1, Math.ceil(length / (brush.radius * DAB_STEP)))
    const changed: number[] = []
    for (let i = stroke.last ? 1 : 0; i <= steps; i++) {
      const t = i / steps
      const centre: Vec3 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t]
      for (const t of paint.paint({ centre, radius: brush.radius, normal, label: stroke.erase ? 0 : brush.label, finest: brush.radius * FINEST })) changed.push(t)
    }
    stroke.last = to
    if (changed.length === 0) return
    stroke.changed = true
    this.repaint(changed)
    this.onPainted?.()
  }

  private placeRing(at: Vec3 | null, normal: Vec3 | null): void {
    const brush = this.brush
    if (!brush || !at || !normal) {
      if (this.ring.visible) this.host.invalidate()
      this.ring.visible = false
      return
    }
    this.ring.position.set(at[0], at[1], at[2])
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(normal[0], normal[1], normal[2]))
    this.ring.scale.setScalar(brush.radius)
    this.ring.visible = true
    this.host.invalidate()
  }

  /** Draw again the chunks that changed. */
  private build(): void {
    const paint = this.paint
    const normals = this.normals
    if (this.dirty.size === 0) return
    if (!paint || !normals) {
      this.dirty.clear()
      return
    }
    for (const k of this.dirty) {
      const old = this.chunks.get(k)
      if (old) {
        this.group.remove(old)
        old.geometry.dispose()
        this.chunks.delete(k)
      }
      const pieces = buildPieces(paint, normals, k * CHUNK, Math.min(paint.triangles, (k + 1) * CHUNK))
      if (pieces.labels.length === 0) continue
      const colours = new Float32Array(pieces.labels.length * 3)
      for (let v = 0; v < pieces.labels.length; v++) {
        const l = pieces.labels[v] * 3
        if (l + 2 >= this.colours.length) continue
        colours[v * 3] = this.colours[l]
        colours[v * 3 + 1] = this.colours[l + 1]
        colours[v * 3 + 2] = this.colours[l + 2]
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(pieces.positions, 3))
      geometry.setAttribute('normal', new THREE.BufferAttribute(pieces.normals, 3))
      geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3))
      geometry.computeBoundingSphere()
      const mesh = new THREE.Mesh(geometry, this.material)
      mesh.renderOrder = 2
      // Picks go to the scan underneath: the paint is a coat on it.
      mesh.raycast = () => {}
      this.chunks.set(k, mesh)
      this.group.add(mesh)
    }
    this.dirty.clear()
  }

  private dropChunks(): void {
    for (const mesh of this.chunks.values()) {
      this.group.remove(mesh)
      mesh.geometry.dispose()
    }
    this.chunks.clear()
    this.dirty.clear()
  }
}

const scenes = new WeakMap<SceneManager, Map<string, PaintScene>>()

/** A workspace's part of a viewport — made on first use, one for each owner
 *  in each viewport, so that two workspaces paint without touching the
 *  other's. */
export function paintSceneOf(scene: SceneManager, owner?: string, coat?: number): PaintScene
export function paintSceneOf(scene: SceneManager | null, owner?: string, coat?: number): PaintScene | null
export function paintSceneOf(scene: SceneManager | null, owner = 'colorize', coat = 1): PaintScene | null {
  if (!scene) return null
  let owners = scenes.get(scene)
  if (!owners) scenes.set(scene, (owners = new Map()))
  let paint = owners.get(owner)
  if (!paint) owners.set(owner, (paint = new PaintScene(scene, owner, coat)))
  return paint
}
