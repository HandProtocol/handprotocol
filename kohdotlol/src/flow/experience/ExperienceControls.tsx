import type { ReactNode } from 'react'
import type { MotionSetting, PreferencesApi } from './types'

interface Props {
  prefs: PreferencesApi
  onSound: (on: boolean) => void
  canSkip: boolean
  onSkip: () => void
}

const MOTION_ORDER: MotionSetting[] = ['auto', 'full', 'reduced']
const MOTION_LABEL: Record<MotionSetting, string> = { auto: 'Auto', full: 'Full', reduced: 'Reduced' }

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="flow-controls__icon" viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  )
}

/** A discreet cluster in a corner: sound, motion, pace, and a way past the film. */
export function ExperienceControls({ prefs, onSound, canSkip, onSkip }: Props) {
  const { sound, motion, pace } = prefs.prefs
  const nextMotion = MOTION_ORDER[(MOTION_ORDER.indexOf(motion) + 1) % MOTION_ORDER.length]
  const nextPace = pace === 'cinematic' ? 'fast' : 'cinematic'

  return (
    <div className="flow-controls" role="group" aria-label="Sound and motion">
      {canSkip ? (
        <button type="button" className="flow-controls__skip" onClick={onSkip}>
          Skip
          <Icon>
            <path d="m7 7 5 5-5 5M13 7l5 5-5 5" />
          </Icon>
        </button>
      ) : null}

      <button type="button" className="flow-controls__btn" aria-pressed={sound} aria-label="Sound" data-tip={sound ? 'Sound on' : 'Sound off'} onClick={() => onSound(!sound)}>
        <Icon>
          <path d="M4 10v4h3l4 3.5v-11L7 10H4Z" />
          {sound ? <path d="M14.5 9.5a3.5 3.5 0 0 1 0 5M17 7a7 7 0 0 1 0 10" /> : <path d="m15 10 4 4m0-4-4 4" />}
        </Icon>
      </button>

      <button
        type="button"
        className="flow-controls__btn"
        aria-label={`Motion: ${MOTION_LABEL[motion]}. Change to ${MOTION_LABEL[nextMotion]}.`}
        data-tip={`Motion: ${MOTION_LABEL[motion]}`}
        onClick={() => prefs.set({ motion: nextMotion })}
      >
        <Icon>
          {motion === 'reduced' ? (
            <path d="M5 8h14M5 12h14M5 16h14" />
          ) : motion === 'full' ? (
            <path d="M4 8c2.5-2 4.5 2 8 0s5.5-2 8 0M4 12c2.5-2 4.5 2 8 0s5.5-2 8 0M4 16c2.5-2 4.5 2 8 0s5.5-2 8 0" />
          ) : (
            <path d="M4 8c2.5-2 4.5 2 8 0s5.5-2 8 0M5 12h14M4 16c2.5-2 4.5 2 8 0s5.5-2 8 0" />
          )}
        </Icon>
      </button>

      <button
        type="button"
        className="flow-controls__btn"
        aria-label={`Pace: ${pace === 'cinematic' ? 'Cinematic' : 'Fast'}. Change to ${nextPace === 'cinematic' ? 'Cinematic' : 'Fast'}.`}
        data-tip={`Pace: ${pace === 'cinematic' ? 'Cinematic' : 'Fast'}`}
        onClick={() => prefs.set({ pace: nextPace })}
      >
        <Icon>
          <circle cx="12" cy="12" r="7.5" />
          {pace === 'cinematic' ? <path d="M12 8v4l2.5 1.5" /> : <path d="m9.5 9 3 3-3 3M13 9l3 3-3 3" />}
        </Icon>
      </button>
    </div>
  )
}
