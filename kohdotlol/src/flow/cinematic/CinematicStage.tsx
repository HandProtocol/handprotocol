import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CinematicStateId, MediaManifest } from '../config/timeline'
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
/** How long a travel waits for its film to start before the crop glides on the clock. */
const WAIT_FOR_FILM_MS = 1500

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

const clampPoint = (p: Point): Point => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) })
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** The film element carrying a travel: playing, and inside the stretch it covers. */
function travelling(films: ReadonlyArray<{ current: HTMLVideoElement | null }>, from: number, to: number): HTMLVideoElement | null {
  for (const ref of films) {
    const el = ref.current
    if (el && !el.paused && el.currentTime >= from - 0.25 && el.currentTime <= to) return el
  }
  return null
}

/**
 * Moves the crop of every picture element to the focal point of where the film is going.
 *
 * During a travel the crop moves with the film: its share of the way is the film's share of
 * the way, so it is done the moment the camera lands. (Gliding after the stop read as a jerk:
 * the camera settled, then the picture slid sideways on its own. koH, 2026-12-21.) Otherwise,
 * and when no film is playing, it glides for 1.6 s. Not a CSS transition: WebKit does not
 * animate object-position on a video, so on iPhones the film snapped while the stills glided.
 */
function useCrop(
  manifest: MediaManifest,
  stateId: CinematicStateId,
  mobile: boolean,
  pictures: ReadonlyArray<{ current: HTMLElement | null }>,
  films: ReadonlyArray<{ current: HTMLVideoElement | null }>,
): void {
  const now = useRef<Point | null>(null)
  const write = (p: Point) => {
    const value = `${Math.round(p.x * 1000) / 10}% ${Math.round(p.y * 1000) / 10}%`
    for (const el of pictures) if (el.current) el.current.style.objectPosition = value
  }
  useEffect(() => {
    const state = manifest.states[stateId]
    const travel = state?.kind === 'transition' ? state : null
    const dest = travel ? manifest.states[travel.settlesTo] : state
    const to = clampPoint(dest ? (mobile ? dest.mobileFocal : dest.focal) : { x: 0.5, y: 0.5 })
    const from = now.current ?? to
    const still = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (still || (from.x === to.x && from.y === to.y)) {
      now.current = to
      write(to)
      return
    }
    let raf = 0
    const begun = performance.now()
    // a travel: follow the film from where it is now to the end of the stretch
    let film: HTMLVideoElement | null = null
    let filmFrom = 0
    let kFrom = 0
    let k = 0
    const tick = (stamp: number) => {
      if (travel && !film) {
        film = travelling(films, travel.start, travel.end)
        if (film) {
          filmFrom = Math.min(film.currentTime, travel.end - 0.05)
          kFrom = k
        }
      }
      if (film && travel) {
        // a stall holds the crop where it is rather than letting it run ahead of the picture
        k = Math.max(k, kFrom + (1 - kFrom) * clamp01((film.currentTime - filmFrom) / (travel.end - filmFrom)))
      } else if (!travel || stamp - begun >= WAIT_FOR_FILM_MS) {
        // no film to follow (stills, or it never started): glide on the clock
        k = Math.max(k, clamp01((stamp - begun - (travel ? WAIT_FOR_FILM_MS : 0)) / GLIDE_MS))
      }
      const e = easeGlide(k)
      now.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }
      write(now.current)
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, stateId, mobile])
}

/**
 * The picture: two poster images under two videos. The engine owns what they
 * show and how opaque they are; this component only supplies the elements and
 * keeps the crop on the focal point of where the film is going (useCrop, the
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
  useCrop(manifest, stateId, mobile, [poster, posterNext, a, b], [a, b])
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
