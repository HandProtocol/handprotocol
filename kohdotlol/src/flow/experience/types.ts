import type { Pace } from '../cinematic/types'

export type MotionSetting = 'full' | 'reduced'

/** ExperiencePreferences: what the visitor chose, kept in localStorage. */
export interface Preferences {
  /** Off until the visitor turns it on. Never plays by itself. */
  sound: boolean
  /** full (the default) plays the film; reduced is the visitor's "no video": stills only. */
  motion: MotionSetting
  /** True once the visitor has picked one of the two themselves (the Enter screen or the corner control). */
  motionChosen: boolean
  pace: Pace
  /** True once this browser has watched the awakening. */
  seenIntro: boolean
  /** Skip the film: every step on one panel, the picture stays put. */
  express: boolean
}

export interface PreferencesApi {
  prefs: Preferences
  /** Stills only: the visitor turned the video off, or their system asks for less motion and they have not chosen yet. */
  reducedMotion: boolean
  /** The system asks for less motion and the visitor has not chosen: ask before anything moves. */
  askFirst: boolean
  set(patch: Partial<Preferences>): void
}

/** The sound layer. Every call is a no-op until the visitor has turned sound on. */
export interface SoundApi {
  /** Call from a click handler: browsers only start audio inside a gesture. */
  setEnabled(on: boolean): void
  /** The bed changes with the place: 'water' in the stone world, 'garden' after the reveal. */
  setScene(scene: 'silent' | 'void' | 'water' | 'garden'): void
  /** One-shot cues. */
  cue(name: 'select' | 'advance' | 'back' | 'error' | 'bloom'): void
  destroy(): void
}
