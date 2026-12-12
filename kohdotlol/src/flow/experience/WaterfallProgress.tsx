import type { BookingStep } from '../booking/types'
import { countedSteps, STEP_COPY } from '../booking/ui/copy'
import { useHeld } from '../booking/ui/useHeld'

interface Props {
  steps: BookingStep[]
  current: BookingStep
  visible: boolean
  onVisit: (step: BookingStep) => void
}

/** Keep in step with the container's leave transition. */
const LEAVE_MS = 360

/**
 * A run of small square pools joined by channels. Water has reached every pool
 * behind the current one; those are the way back.
 */
export function WaterfallProgress({ steps, current, visible, onVisit }: Props) {
  const { shown, open } = useHeld(current, visible, LEAVE_MS)
  const counted = countedSteps(steps)
  const at = counted.indexOf(shown as BookingStep)
  if (counted.length < 2) return null

  return (
    <nav className="flow-progress" aria-label="Booking progress" data-open={open} aria-hidden={!open} inert={!open}>
      <p className="flow-sr">{at >= 0 ? `Step ${at + 1} of ${counted.length}` : 'Sent'}</p>
      <ol>
        {counted.map((step, index) => {
          const state = at < 0 || index < at ? 'filled' : index === at ? 'current' : 'empty'
          const label = STEP_COPY[step].label
          return (
            <li key={step} data-state={state}>
              {state === 'filled' ? (
                <button type="button" className="flow-progress__pool" aria-label={`Back to: ${label}`} title={label} onClick={() => onVisit(step)}>
                  <span aria-hidden="true" />
                </button>
              ) : (
                <span className="flow-progress__pool" aria-current={state === 'current' ? 'step' : undefined} title={label}>
                  <span aria-hidden="true" />
                  <span className="flow-sr">{label}</span>
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
