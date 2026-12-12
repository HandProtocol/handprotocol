import { useEffect, useState } from 'react'

interface Props {
  phase: 'loading' | 'awakening' | 'done'
  progress: number
  onSkip: () => void
}

/** Keep in step with the veil's fade in flow.css. */
const FADE_MS = 900

/**
 * What stands over the cube while the film arrives: the name, one line, and a
 * channel that fills. The middle is left clear so the cube is never hidden.
 */
export function LoadingExperience({ phase, progress, onSkip }: Props) {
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
      <div className="flow-loading__words" aria-hidden="true">
        <p className="flow-loading__mark">koh.lol</p>
        <p className="flow-loading__line">Finding your flow.</p>
        <span className="flow-loading__channel">
          <span style={{ transform: `scaleX(${filled})` }} />
        </span>
      </div>
      <p className="flow-sr" role="status">
        {phase === 'loading' ? 'Loading' : ''}
      </p>
      {phase === 'awakening' ? (
        <button type="button" className="flow-loading__skip" onClick={onSkip}>
          Skip
        </button>
      ) : null}
    </div>
  )
}
