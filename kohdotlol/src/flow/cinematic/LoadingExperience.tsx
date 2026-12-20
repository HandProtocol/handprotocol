import { useEffect, useState } from 'react'

interface Props {
  /** enter: the film waits for a tap (or has not shown that it plays); the button stands where the channel does. */
  phase: 'enter' | 'loading' | 'awakening' | 'done'
  progress: number
  /** The system asks for less motion: offer the way in without the film as well. */
  stillOffered: boolean
  onSkip: () => void
  onEnter: (withVideo: boolean) => void
}

/** Keep in step with the veil's fade in flow.css. */
const FADE_MS = 900

/**
 * What stands over the cube while the film arrives: the name, one line, and a
 * channel that fills (or, when the film needs a tap, the Enter button). The middle is left clear so the
 * cube is never hidden. Skip is there from the first moment to the last, whatever the film does.
 */
export function LoadingExperience({ phase, progress, stillOffered, onSkip, onEnter }: Props) {
  const [gone, setGone] = useState(phase === 'done')

  useEffect(() => {
    if (phase !== 'done') {
      setGone(false)
      return
    }
    const timer = window.setTimeout(() => setGone(true), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  if (gone) return null

  const filled = Math.max(0, Math.min(1, progress))

  return (
    <div className="flow-loading" data-phase={phase} inert={phase === 'done'}>
      {phase === 'enter' ? (
        <div className="flow-loading__words flow-enter" role="group" aria-labelledby="flow-enter-line">
          <p className="flow-loading__mark" aria-hidden="true">
            koh.lol
          </p>
          <p className="flow-loading__line" id="flow-enter-line">
            This site opens with a silent film.
          </p>
          <div className="flow-enter__ways">
            <button type="button" className="flow-enter__way flow-enter__way--main" onClick={() => onEnter(true)}>
              Enter
            </button>
            {stillOffered ? (
              <button type="button" className="flow-enter__way" onClick={() => onEnter(false)}>
                Enter without video
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flow-loading__words" aria-hidden="true">
          <p className="flow-loading__mark">koh.lol</p>
          <p className="flow-loading__line">Finding your flow.</p>
          <span className="flow-loading__channel">
            <span style={{ transform: `scaleX(${filled})` }} />
          </span>
        </div>
      )}
      <p className="flow-sr" role="status">
        {phase === 'loading' ? 'Loading' : ''}
      </p>
      {phase === 'done' ? null : (
        <button type="button" className="flow-loading__skip" aria-label="Skip to booking" onClick={onSkip}>
          Skip
        </button>
      )}
    </div>
  )
}
