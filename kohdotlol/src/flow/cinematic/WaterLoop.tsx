/**
 * WaterLoop: real flowing water over a held frame.
 *
 * A short clip cut from the film in which the stone is the held frame itself
 * and only the water plays (scripts/water-loop), looped over the stage while
 * the film rests. It takes the stage's crop, fades in once it is playing and
 * the crop has settled, and is gone the moment the film moves on. If it cannot
 * play, nothing shows and the held frame stays as it was. It copies the stage's
 * crop whenever it changes: a copy taken once could leave it off the picture
 * under it while the crop was still moving, and it then showed shifted.
 */
import { useEffect, useRef } from 'react'

interface WaterLoopProps {
  src: string
  /** The held frame it plays over. */
  poster: string
  active: boolean
}

const SETTLE_MS = 900
const RATE = 0.6

export function WaterLoop({ src, poster, active }: WaterLoopProps) {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = ref.current
    if (!active || !video) return
    let cancelled = false
    const stage = video.parentElement?.querySelector<HTMLElement>('.flow-stage__video, .flow-stage__poster')
    const crop = () => {
      if (stage) video.style.objectPosition = stage.style.objectPosition || '50% 50%'
    }
    crop()
    video.defaultPlaybackRate = RATE
    video.playbackRate = RATE
    const settled = new Promise<void>((resolve) => window.setTimeout(resolve, SETTLE_MS))
    const playing = video.play().then(
      () => true,
      () => false,
    )
    void Promise.all([playing, settled]).then(([ok]) => {
      if (cancelled || !ok) return
      crop()
      video.playbackRate = RATE
      video.dataset.on = ''
    })
    const follow = stage ? new MutationObserver(crop) : null
    if (stage) follow?.observe(stage, { attributes: true, attributeFilter: ['style'] })
    window.addEventListener('resize', crop, { passive: true })
    return () => {
      cancelled = true
      follow?.disconnect()
      window.removeEventListener('resize', crop)
      delete video.dataset.on // off at once: the film is about to move under it
      video.pause()
    }
  }, [active, src])

  return (
    <video
      ref={ref}
      className="flow-spatial__water flow-spatial__water--clip"
      src={active ? src : undefined}
      poster={poster}
      muted
      loop
      autoPlay
      playsInline
      {...{ 'webkit-playsinline': '' }}
      preload="auto"
      disablePictureInPicture
      aria-hidden="true"
      tabIndex={-1}
    />
  )
}
