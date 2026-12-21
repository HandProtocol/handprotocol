import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { MediaManifest } from '../config/timeline'
import type { StageEngine } from './engine'
import { objectPosition, type Framing } from './engineLogic'
import './stage.css'

export interface CinematicStageProps {
  engine: StageEngine
  manifest: MediaManifest
  /** Whose framing to take, and how long the glide there may last (framingFor). */
  framing: Framing
}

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
export function CinematicStage({ engine, manifest, framing }: CinematicStageProps) {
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

  const mobile = useMobileCrop()
  const state = manifest.states[framing.id]
  const position = objectPosition(state ? (mobile ? state.mobileFocal : state.focal) : { x: 0.5, y: 0.5 })
  const crop = { objectPosition: position, '--flow-glide': `${Math.round(framing.glide * 1000)}ms` } as CSSProperties

  return (
    <div className="flow-stage" aria-hidden="true" data-crop={mobile ? 'mobile' : 'wide'}>
      <img ref={poster} className="flow-stage__poster" alt="" decoding="async" draggable={false} style={crop} />
      <img ref={posterNext} className="flow-stage__poster" alt="" decoding="async" draggable={false} style={crop} />
      <div ref={film} className="flow-stage__film">
        <video ref={a} className="flow-stage__video" muted playsInline preload="auto" disablePictureInPicture tabIndex={-1} style={crop} />
        <video ref={b} className="flow-stage__video" muted playsInline preload="auto" disablePictureInPicture tabIndex={-1} style={crop} />
      </div>
    </div>
  )
}

export default CinematicStage
