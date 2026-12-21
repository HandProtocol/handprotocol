import type { ReactNode } from 'react'
import type { PreferencesApi } from './types'

interface Props {
  prefs: PreferencesApi
  onSound: (on: boolean) => void
  /** The film is playing or on its way (not turned off, refused or failed). */
  videoOn: boolean
  onVideo: (on: boolean) => void
  canSkip: boolean
  onSkip: () => void
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="flow-controls__icon" viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  )
}

/** A discreet cluster in a corner: sound, video, pace, and a way past the film. */
export function ExperienceControls({ prefs, onSound, videoOn, onVideo, canSkip, onSkip }: Props) {
  const { sound, pace } = prefs.prefs
  const nextPace = pace === 'cinematic' ? 'fast' : 'cinematic'

  return (
    <div className="flow-controls" role="group" aria-label="Sound and video">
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

      {/* data-video-toggle: the engine's tap-anywhere start leaves this button alone */}
      <button type="button" className="flow-controls__video" data-video-toggle="" onClick={() => onVideo(!videoOn)}>
        <Icon>{videoOn ? <path d="M9 7v10M15 7v10" /> : <path d="m9 6.5 8 5.5-8 5.5v-11Z" />}</Icon>
        {videoOn ? 'Stop video' : 'Play video'}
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
