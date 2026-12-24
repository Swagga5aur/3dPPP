// SPDX-License-Identifier: AGPL-3.0-only
// The picture laid onto the model, as the panel shows it and enlarged in a
// window of its own: each pair's spot on it, the patch of colour picked,
// and a click to place a spot or pick a patch.
//
// The enlarged picture floats over the viewport rather than covering it,
// so a pair is picked on the picture and then on the model, pair after
// pair, without the window closing between. It zooms about the cursor with
// the wheel and pans with a drag; a click that does not move places the
// spot. The picture is laid out at its zoomed size, not scaled, so it stays
// sharp and the pairs' dots keep their size.

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { PAIR_COLOURS, useColorize, type ProjectionPicture } from '../state/colorizeStore'
import { cancelPair, pickPicture, pickRegion, startPair } from '../app/pictureProjection'
import { useT } from '../useT'

/** The patch picked, shown over the picture: the rest dimmed, its edge
 *  drawn light. */
function RegionOverlay({ mask, cols, rows }: { mask: Uint8Array; cols: number; rows: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const image = ctx.createImageData(cols, rows)
    const px = image.data
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const o = j * cols + i
        if (mask[o] === 0) {
          px[o * 4 + 3] = 150
          continue
        }
        const edge =
          (i > 0 && mask[o - 1] === 0) || (i < cols - 1 && mask[o + 1] === 0) || (j > 0 && mask[o - cols] === 0) || (j < rows - 1 && mask[o + cols] === 0)
        if (edge) px.set([255, 255, 255, 255], o * 4)
      }
    ctx.putImageData(image, 0, 0)
  }, [mask, cols, rows])
  return <canvas ref={canvas} className="colorize-region" width={cols} height={rows} />
}

/** Whether a click on the picture does something now: a pair's spot, or a
 *  patch of colour. */
export function usePicturePicking(): boolean {
  const step = useColorize((s) => s.projStep)
  const pickingRegion = useColorize((s) => s.projPickRegion)
  return step === 'picture' || step === 'either' || (pickingRegion && step === null)
}

/** A click at (u, v) on the picture, shares of its width and height. */
export function pickOnPicture(u: number, v: number): void {
  const s = useColorize.getState()
  if (s.projStep === 'picture' || s.projStep === 'either') pickPicture(u, v)
  else if (s.projPickRegion && s.projStep === null) pickRegion(u, v)
}

/** The picture with the patch picked and the pairs' spots over it. */
export function PictureLayers({ picture }: { picture: ProjectionPicture }) {
  const pairs = useColorize((s) => s.projPairs)
  const pickingRegion = useColorize((s) => s.projPickRegion)
  const region = useColorize((s) => s.projRegion)
  return (
    <>
      <img src={picture.url} alt={picture.name} draggable={false} />
      {pickingRegion && region && <RegionOverlay mask={region.mask} cols={picture.cols} rows={picture.rows} />}
      {pairs.map((p, i) =>
        p.picture ? (
          <span
            key={i}
            className="colorize-pair-dot"
            style={{ left: `${p.picture[0] * 100}%`, top: `${p.picture[1] * 100}%`, background: PAIR_COLOURS[i % PAIR_COLOURS.length] }}
          >
            {i + 1}
          </span>
        ) : null,
      )}
    </>
  )
}

const MAX_ZOOM = 16
/** A press that moves further than this, in screen pixels, pans rather
 *  than picks. */
const DRAG = 4

/** The picture enlarged, in a window that floats over the viewport. */
export function PictureWindow({ picture, ready, onClose }: { picture: ProjectionPicture; ready: boolean; onClose: () => void }) {
  const t = useT()
  const step = useColorize((s) => s.projStep)
  const pairs = useColorize((s) => s.projPairs)
  const picking = usePicturePicking()
  const [at, setAt] = useState(() => ({ x: Math.max(16, window.innerWidth - 620), y: 72 }))
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [width, setWidth] = useState(0)
  const view = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  // The viewport's width: the picture's width at zoom 1.
  useLayoutEffect(() => {
    const el = view.current
    if (!el) return
    const watch = new ResizeObserver(() => setWidth(el.clientWidth))
    watch.observe(el)
    setWidth(el.clientWidth)
    return () => watch.disconnect()
  }, [])

  // The wheel zooms about the cursor; listened to directly, as the page
  // must not scroll with it.
  const state = useRef({ zoom, pan })
  state.current = { zoom, pan }
  useEffect(() => {
    const el = view.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = el.getBoundingClientRect()
      const mx = e.clientX - box.left, my = e.clientY - box.top
      const { zoom: z, pan: p } = state.current
      const next = Math.min(MAX_ZOOM, Math.max(1, z * Math.exp(-e.deltaY * 0.0015)))
      const k = next / z
      setZoom(next)
      setPan({ x: mx - (mx - p.x) * k, y: my - (my - p.y) * k })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const press = useRef<{ x: number; y: number; pan: { x: number; y: number }; moved: boolean } | null>(null)
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    press.current = { x: e.clientX, y: e.clientY, pan, moved: false }
  }
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p) return
    const dx = e.clientX - p.x, dy = e.clientY - p.y
    if (!p.moved && Math.hypot(dx, dy) < DRAG) return
    p.moved = true
    setPan({ x: p.pan.x + dx, y: p.pan.y + dy })
  }
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current
    press.current = null
    if (!p || p.moved || !stage.current) return
    const box = stage.current.getBoundingClientRect()
    const u = (e.clientX - box.left) / box.width, v = (e.clientY - box.top) / box.height
    if (u >= 0 && v >= 0 && u <= 1 && v <= 1) pickOnPicture(u, v)
  }

  // The window moved by its title bar.
  const moving = useRef<{ x: number; y: number; at: { x: number; y: number } } | null>(null)
  const onHeadDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    moving.current = { x: e.clientX, y: e.clientY, at }
  }
  const onHeadMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const m = moving.current
    if (!m) return
    setAt({ x: Math.max(0, m.at.x + e.clientX - m.x), y: Math.max(0, m.at.y + e.clientY - m.y) })
  }

  const fit = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }
  const zoomBy = (k: number) => {
    const el = view.current
    if (!el) return
    const mx = el.clientWidth / 2, my = el.clientHeight / 2
    const next = Math.min(MAX_ZOOM, Math.max(1, zoom * k))
    setPan({ x: mx - (mx - pan.x) * (next / zoom), y: my - (my - pan.y) * (next / zoom) })
    setZoom(next)
  }

  return createPortal(
    <div className="colorize-zoomwin" data-test="colorize-zoom-window" style={{ left: at.x, top: at.y }} role="dialog" aria-label={t('colorize.zoom.title', { file: picture.name })}>
      <div className="colorize-zoomwin-head" onPointerDown={onHeadDown} onPointerMove={onHeadMove} onPointerUp={() => (moving.current = null)}>
        <span className="colorize-zoomwin-title">{t('colorize.zoom.title', { file: picture.name })}</span>
        <button onClick={() => zoomBy(1 / 1.5)} title={t('colorize.zoom.out')} aria-label={t('colorize.zoom.out')}>
          −
        </button>
        <span className="colorize-zoomwin-zoom">{Math.round(zoom * 100)}%</span>
        <button onClick={() => zoomBy(1.5)} title={t('colorize.zoom.in')} aria-label={t('colorize.zoom.in')}>
          +
        </button>
        <button onClick={fit} title={t('colorize.zoom.fit.title')}>
          {t('colorize.zoom.fit')}
        </button>
        <button data-test="colorize-zoom-close" onClick={onClose} title={t('colorize.zoom.close')} aria-label={t('colorize.zoom.close')}>
          ×
        </button>
      </div>
      <div className="colorize-zoomwin-bar">
        {step !== null ? (
          <>
            <span className="hint">
              {t(step === 'either' ? 'colorize.project.pick.either' : step === 'picture' ? 'colorize.project.pick.picture' : 'colorize.project.pick.model', {
                n: pairs.length,
              })}
            </span>
            <button className="primary" onClick={cancelPair} title={t('colorize.project.stop.title')}>
              {t('colorize.project.stop')}
            </button>
          </>
        ) : (
          <>
            <span className="hint">{t('colorize.zoom.hint')}</span>
            <button disabled={!ready} onClick={startPair} title={t('colorize.project.pair.title')}>
              {t('colorize.project.pair')}
            </button>
          </>
        )}
      </div>
      <div
        ref={view}
        className={'colorize-zoomwin-view' + (picking ? ' picking' : '')}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (press.current = null)}
      >
        <div
          ref={stage}
          className="colorize-zoomwin-stage"
          style={{ width: width * zoom, transform: `translate(${pan.x}px, ${pan.y}px)` }}
        >
          <PictureLayers picture={picture} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
