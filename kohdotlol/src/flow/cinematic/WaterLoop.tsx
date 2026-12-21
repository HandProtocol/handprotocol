/**
 * WaterLoop: real flowing water over a held frame.
 *
 * A short clip cut from the film in which the stone is the held frame itself
 * and only the water plays (scripts/water-loop), looped over the stage while
 * the film rests. It takes the stage's crop, fades in once it is playing and
 * the crop has settled, and is gone the moment the film moves on. If it cannot
 * play, nothing shows and the held frame stays as it was.
 */
import { useEffect, useRef } from 'react'

interface WaterLoopProps {
  src: string
  active: boolean
}

const SETTLE_MS = 900
/** Longest to wait for a crop still gliding (after a jump) before showing anyway. */
const GLIDE_WAIT_MS = 2000
const RATE = 0.6

export function WaterLoop({ src, active }: WaterLoopProps) {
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
    // Never over a picture that is still moving into place: two layers sliding apart read as a glitch.
    const gliding = () => !!stage && getComputedStyle(stage).objectPosition !== (stage.style.objectPosition || '50% 50%')
    const settled = new Promise<void>((resolve) => {
      const giveUp = performance.now() + SETTLE_MS + GLIDE_WAIT_MS
      const check = () => {
        if (cancelled || !gliding() || performance.now() > giveUp) resolve()
        else window.setTimeout(check, 100)
      }
      window.setTimeout(check, SETTLE_MS)
    })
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
    window.addEventListener('resize', crop, { passive: true })
    return () => {
      cancelled = true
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
      muted
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      aria-hidden="true"
      tabIndex={-1}
    />
  )
}
