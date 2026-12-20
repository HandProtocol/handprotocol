import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MediaManifest } from '../config/timeline'
import type { StageEngine } from './engine'
import { objectPosition } from './engineLogic'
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

/**
 * The picture: two poster images under two videos. The engine owns what they
 * show and how opaque they are; this component only supplies the elements and
 * keeps the crop on the current state's focal point (eased in stage.css, and
 * the same for posters and film so swapping one for the other does not shift).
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
  const position = objectPosition(state ? (mobile ? state.mobileFocal : state.focal) : { x: 0.5, y: 0.5 })
  const crop = { objectPosition: position }
  const first = manifest.states.LOADING.poster
  const video = { ...OLD_INLINE, className: 'flow-stage__video', muted: true, playsInline: true, autoPlay: true, preload: 'auto', poster: first, disablePictureInPicture: true, tabIndex: -1, style: crop }

  return (
    <div className="flow-stage" aria-hidden="true" data-crop={mobile ? 'mobile' : 'wide'}>
      <img ref={poster} className="flow-stage__poster" alt="" decoding="async" draggable={false} style={crop} />
      <img ref={posterNext} className="flow-stage__poster" alt="" decoding="async" draggable={false} style={crop} />
      <div ref={film} className="flow-stage__film">
        <video ref={a} {...video} />
        <video ref={b} {...video} />
      </div>
    </div>
  )
}

export default CinematicStage
