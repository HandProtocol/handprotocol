import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MediaManifest } from '../config/timeline'
import type { StageEngine } from './engine'
import './stage.css'

export interface CinematicStageProps {
  engine: StageEngine
  manifest: MediaManifest
}

/** React has no name for the older spelling iPhone browsers still read. */
const OLD_INLINE = { 'webkit-playsinline': '' }

/** Portrait or narrow: the crop follows mobileFocal. */
const MOBILE_QUERY = '(orientation: portrait), (max-width: 720px)'

function useMobileCrop(): boolean {
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches)
  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY)
    const onChange = () => setMobile(query.matches)
    onChange()
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return mobile
}

/** The crop glide: 1.6 s, cubic-bezier(0.4, 0, 0.2, 1). */
const GLIDE_MS = 1600

function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3
  return (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (at(x1, x2, mid) < x) lo = mid
      else hi = mid
    }
    return at(y1, y2, (lo + hi) / 2)
  }
}
const easeGlide = bezier(0.4, 0, 0.2, 1)

interface Point {
  x: number
  y: number
}

/**
 * Glides the crop of every picture element to `focal`, frame by frame.
 * Not a CSS transition: WebKit does not animate object-position on a video,
 * so on iPhones the film snapped to its new crop while the stills glided,
 * and the picture jumped sideways when a step arrived.
 */
function useCropGlide(focal: Point, elements: ReadonlyArray<{ current: HTMLElement | null }>): void {
  const now = useRef<Point>(focal)
  const write = (p: Point) => {
    const value = `${Math.round(p.x * 1000) / 10}% ${Math.round(p.y * 1000) / 10}%`
    for (const el of elements) if (el.current) el.current.style.objectPosition = value
  }
  useEffect(() => {
    const from = { ...now.current }
    const to = { x: Math.min(1, Math.max(0, focal.x)), y: Math.min(1, Math.max(0, focal.y)) }
    const still = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (still || (from.x === to.x && from.y === to.y)) {
      now.current = to
      write(to)
      return
    }
    let raf = 0
    const begun = performance.now()
    const tick = (stamp: number) => {
      const k = easeGlide(Math.min(1, (stamp - begun) / GLIDE_MS))
      now.current = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }
      write(now.current)
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focal.x, focal.y])
}

/**
 * The picture: two poster images under two videos. The engine owns what they
 * show and how opaque they are; this component only supplies the elements and
 * keeps the crop on the current state's focal point (glided by useCropGlide, the
 * same for posters and film so swapping one for the other does not shift).
 */
export function CinematicStage({ engine, manifest }: CinematicStageProps) {
  const a = useRef<HTMLVideoElement>(null)
  const b = useRef<HTMLVideoElement>(null)
  const film = useRef<HTMLDivElement>(null)
  const poster = useRef<HTMLImageElement>(null)
  const posterNext = useRef<HTMLImageElement>(null)

  useEffect(() => {
    if (!a.current || !b.current || !film.current || !poster.current || !posterNext.current) return
    return engine.attach({
      a: a.current,
      b: b.current,
      film: film.current,
      poster: poster.current,
      posterNext: posterNext.current,
    })
  }, [engine])

  const stateId = useSyncExternalStore(
    engine.subscribe,
    () => engine.getSnapshot().state,
    () => engine.getSnapshot().state,
  )
  const mobile = useMobileCrop()
  const state = manifest.states[stateId]
  const focal = state ? (mobile ? state.mobileFocal : state.focal) : { x: 0.5, y: 0.5 }
  useCropGlide(focal, [poster, posterNext, a, b])
  const first = manifest.states.LOADING.poster
  const video = { ...OLD_INLINE, className: 'flow-stage__video', muted: true, playsInline: true, autoPlay: true, preload: 'auto', poster: first, disablePictureInPicture: true, tabIndex: -1 }

  return (
    <div className="flow-stage" aria-hidden="true" data-crop={mobile ? 'mobile' : 'wide'}>
      <img ref={poster} className="flow-stage__poster" alt="" decoding="async" draggable={false} />
      <img ref={posterNext} className="flow-stage__poster" alt="" decoding="async" draggable={false} />
      <div ref={film} className="flow-stage__film">
        <video ref={a} {...video} />
        <video ref={b} {...video} />
      </div>
    </div>
  )
}

export default CinematicStage
