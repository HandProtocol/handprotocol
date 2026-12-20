/**
 * MediaManifest: the one place that knows where things are in the footage.
 *
 * Every timestamp below was read off the supplied 32.04 s film
 * (media-src/infinite-flow-32s.mp4, 1280x720, 24 fps) with a per-frame motion
 * measure and contact sheets, not by dividing it into equal parts.
 * Booking components never see a timestamp: they ask the director for a rest
 * state by name. Tune values in /playground and paste the export back here.
 *
 * What the film does:
 *    0.0 –  0.9  the stone cube, almost still
 *    0.9 –  6.5  the cube unfolds into the floating waterworks
 *    6.5         the whole structure, held                      (rest: service)
 *    6.5 – 16.0  a slow push in, then the dive along the falls into the courtyard pool
 *   16.0         the courtyard, held                            (rest: date)
 *   16.0 – 20.8  the wall folds in, stairs unfold, the pool spills over
 *   20.8         the waterfall pool, held                       (rest: time)
 *                (the camera turns from sinking to rising here: its stillest frame)
 *   20.8 – 23.5  rise back to the still pool
 *   23.5         the still pool, held                           (rest: details)
 *   23.5 – 31.6  a ring opens in the water, then everything grows
 *   31.6 – 32.0  the garden                                     (rest: complete)
 *
 * The camera never fully stops, so every rest state holds one frame and
 * SpatialEffects keeps its water moving. Looping 20–21 and 23–24 made the
 * picture bob up and down every second; koH found it nauseating (2026-12-04).
 */

import video720 from '../media/flow-720.mp4?url'
import video540 from '../media/flow-540.mp4?url'
import posterCube from '../media/posters/cube.webp?url'
import posterService from '../media/posters/service.webp?url'
import posterDate from '../media/posters/date.webp?url'
import posterTime from '../media/posters/time.webp?url'
import posterDetails from '../media/posters/details.webp?url'
import posterComplete from '../media/posters/complete.webp?url'

export type RestStateId =
  | 'LOADING'
  | 'SERVICE_IDLE'
  | 'DATE_IDLE'
  | 'TIME_IDLE'
  | 'DETAILS_IDLE'
  | 'CONFIRMING'
  | 'COMPLETE_IDLE'

export type TransitionStateId =
  | 'AWAKENING'
  | 'SERVICE_TO_DATE'
  | 'DATE_TO_TIME'
  | 'TIME_TO_DETAILS'
  | 'FINAL_REVEAL'

export type CinematicStateId = RestStateId | TransitionStateId

/** A point in the frame, 0..1 from the top-left. Drives object-position. */
export interface FocalPoint {
  x: number
  y: number
}

export type UiPosition = 'left' | 'center' | 'right'

export interface StateUi {
  /** Where the booking container sits on wide screens. */
  position: UiPosition
  /** Whether the booking container may be on screen in this state. */
  visible: boolean
}

export interface StateEffects {
  /** 0..1 drifting mist over the frame. */
  mist: number
  /** 0..1 warm light shafts (the garden). */
  light: number
  /** 0..1 darkening behind the container side, for contrast. */
  scrim: number
  /** Pointer and ambient ripples on the water. */
  ripples: boolean
}

interface StateBase {
  id: CinematicStateId
  label: string
  /** Seconds in the source film. */
  start: number
  end: number
  /** Playback speed at normal pace. */
  rate: number
  focal: FocalPoint
  mobileFocal: FocalPoint
  ui: StateUi
  effects: StateEffects
  /** Shown before the video is ready, when it fails, and under reduced motion. */
  poster: string
  /** States the engine may go to from here. */
  next: CinematicStateId[]
}

export interface RestState extends StateBase {
  id: RestStateId
  kind: 'rest'
  idle:
    | {
        /** Play start..end forwards, dissolve the tail into the head. Never reversed. */
        mode: 'loop'
        /** Seconds of dissolve between the two video layers. */
        crossfade: number
      }
    | {
        /** Sit on one frame; SpatialEffects keeps it alive. */
        mode: 'hold'
        at: number
      }
}

export interface TransitionState extends StateBase {
  id: TransitionStateId
  kind: 'transition'
  /** Speed for repeat visitors and the "fast" pace setting. */
  fastRate: number
  /** The rest state this transformation settles into. */
  settlesTo: RestStateId
  /** 0..1 of the way through at which the next interface may begin to appear. */
  uiRevealAt: number
}

export type CinematicState = RestState | TransitionState

export interface MediaSource {
  src: string
  type: string
  /** Use when the viewport's short side is at most this many CSS px. */
  maxShortSide?: number
}

export interface MediaManifest {
  version: number
  /** One film, addressed by time ranges. Listed smallest-screen first. */
  sources: MediaSource[]
  duration: number
  fps: number
  aspect: number
  /** Seconds of dissolve when jumping to a state that is not next in the film (going back). */
  jumpCrossfade: number
  states: Record<CinematicStateId, CinematicState>
}

const centre: FocalPoint = { x: 0.5, y: 0.5 }

export const defaultManifest: MediaManifest = {
  version: 1,
  sources: [
    { src: video540, type: 'video/mp4', maxShortSide: 380 },
    { src: video720, type: 'video/mp4' },
  ],
  duration: 32.0,
  fps: 24,
  aspect: 16 / 9,
  jumpCrossfade: 0.7,
  states: {
    LOADING: {
      id: 'LOADING',
      kind: 'rest',
      label: 'The cube',
      start: 0,
      end: 0.9,
      rate: 1,
      idle: { mode: 'hold', at: 0 }, // the film's first frame, and so the poster a phone shows before it may play
      focal: centre,
      mobileFocal: centre,
      ui: { position: 'center', visible: false },
      effects: { mist: 0.7, light: 0, scrim: 0, ripples: false },
      poster: posterCube,
      next: ['AWAKENING'],
    },
    AWAKENING: {
      id: 'AWAKENING',
      kind: 'transition',
      label: 'Awakening',
      start: 0,
      end: 6.5,
      rate: 1,
      fastRate: 2.6,
      settlesTo: 'SERVICE_IDLE',
      uiRevealAt: 0.62,
      focal: centre,
      mobileFocal: centre,
      ui: { position: 'left', visible: false },
      effects: { mist: 0.6, light: 0, scrim: 0.2, ripples: false },
      poster: posterService,
      next: ['SERVICE_IDLE'],
    },
    SERVICE_IDLE: {
      id: 'SERVICE_IDLE',
      kind: 'rest',
      label: 'The waterworks',
      // Held, not looped: the building keeps changing, so a film loop jumps.
      // WaterLoop plays a steadied cut of 5.5 to 7.9 s over this frame, in
      // which only the water moves (scripts/water-loop).
      start: 6.5,
      end: 6.54,
      rate: 0.35,
      idle: { mode: 'hold', at: 6.5 },
      focal: { x: 0.52, y: 0.5 },
      mobileFocal: { x: 0.64, y: 0.42 },
      ui: { position: 'left', visible: true },
      effects: { mist: 0.45, light: 0, scrim: 0.55, ripples: true },
      poster: posterService,
      next: ['SERVICE_TO_DATE'],
    },
    SERVICE_TO_DATE: {
      id: 'SERVICE_TO_DATE',
      kind: 'transition',
      label: 'Into the courtyard',
      start: 6.5,
      end: 16.0,
      rate: 4.0,
      fastRate: 6.0,
      settlesTo: 'DATE_IDLE',
      uiRevealAt: 0.8,
      focal: centre,
      mobileFocal: { x: 0.5, y: 0.5 },
      ui: { position: 'right', visible: false },
      effects: { mist: 0.3, light: 0, scrim: 0.2, ripples: false },
      poster: posterDate,
      next: ['DATE_IDLE'],
    },
    DATE_IDLE: {
      id: 'DATE_IDLE',
      kind: 'rest',
      label: 'The courtyard',
      // Held, not looped: from 16.0 the wall on the left starts folding into
      // the pool, and a loop replayed that fall every second. The water is
      // kept moving by SpatialEffects (LivingWater) over the held frame.
      start: 16.0,
      end: 16.04,
      rate: 0.35,
      idle: { mode: 'hold', at: 16.0 },
      focal: { x: 0.45, y: 0.55 },
      mobileFocal: { x: 0.42, y: 0.5 },
      ui: { position: 'right', visible: true },
      effects: { mist: 0.3, light: 0, scrim: 0.5, ripples: true },
      poster: posterDate,
      next: ['DATE_TO_TIME'],
    },
    DATE_TO_TIME: {
      id: 'DATE_TO_TIME',
      kind: 'transition',
      label: 'The wall folds, the pool spills over',
      start: 16.0,
      end: 20.8,
      rate: 2.4,
      fastRate: 4.0,
      settlesTo: 'TIME_IDLE',
      uiRevealAt: 0.7,
      focal: centre,
      mobileFocal: { x: 0.5, y: 0.55 },
      ui: { position: 'left', visible: false },
      effects: { mist: 0.3, light: 0, scrim: 0.2, ripples: false },
      poster: posterTime,
      next: ['TIME_IDLE'],
    },
    TIME_IDLE: {
      id: 'TIME_IDLE',
      kind: 'rest',
      label: 'The waterfall pool',
      // Held, not looped: see the note at the top.
      start: 20.8,
      end: 20.84,
      rate: 0.35,
      idle: { mode: 'hold', at: 20.8 },
      focal: { x: 0.6, y: 0.6 },
      mobileFocal: { x: 0.8, y: 0.6 },
      ui: { position: 'left', visible: true },
      effects: { mist: 0.4, light: 0, scrim: 0.55, ripples: true },
      poster: posterTime,
      next: ['TIME_TO_DETAILS'],
    },
    TIME_TO_DETAILS: {
      id: 'TIME_TO_DETAILS',
      kind: 'transition',
      label: 'Back to still water',
      start: 20.8,
      end: 23.5,
      rate: 2.0,
      fastRate: 3.2,
      settlesTo: 'DETAILS_IDLE',
      uiRevealAt: 0.55,
      focal: centre,
      mobileFocal: { x: 0.5, y: 0.55 },
      ui: { position: 'right', visible: false },
      effects: { mist: 0.3, light: 0, scrim: 0.2, ripples: false },
      poster: posterDetails,
      next: ['DETAILS_IDLE'],
    },
    DETAILS_IDLE: {
      id: 'DETAILS_IDLE',
      kind: 'rest',
      label: 'The still pool',
      start: 23.5,
      end: 23.54,
      rate: 0.3,
      idle: { mode: 'hold', at: 23.5 },
      focal: { x: 0.42, y: 0.55 },
      mobileFocal: { x: 0.4, y: 0.5 },
      ui: { position: 'right', visible: true },
      effects: { mist: 0.3, light: 0, scrim: 0.55, ripples: true },
      poster: posterDetails,
      next: ['CONFIRMING', 'FINAL_REVEAL'],
    },
    CONFIRMING: {
      // Same water as DETAILS_IDLE. The film only moves on once Kohsi has said yes.
      id: 'CONFIRMING',
      kind: 'rest',
      label: 'Waiting on the answer',
      start: 23.5,
      end: 23.54,
      rate: 0.3,
      idle: { mode: 'hold', at: 23.5 },
      focal: { x: 0.42, y: 0.55 },
      mobileFocal: { x: 0.4, y: 0.5 },
      ui: { position: 'right', visible: true },
      effects: { mist: 0.35, light: 0, scrim: 0.55, ripples: true },
      poster: posterDetails,
      next: ['DETAILS_IDLE', 'FINAL_REVEAL'],
    },
    FINAL_REVEAL: {
      id: 'FINAL_REVEAL',
      kind: 'transition',
      label: 'Everything flows',
      start: 23.5,
      end: 31.6,
      rate: 2.0,
      fastRate: 3.0,
      settlesTo: 'COMPLETE_IDLE',
      uiRevealAt: 0.86,
      focal: centre,
      mobileFocal: { x: 0.5, y: 0.5 },
      ui: { position: 'center', visible: false },
      effects: { mist: 0.2, light: 0.5, scrim: 0, ripples: false },
      poster: posterComplete,
      next: ['COMPLETE_IDLE'],
    },
    COMPLETE_IDLE: {
      id: 'COMPLETE_IDLE',
      kind: 'rest',
      label: 'The garden',
      start: 31.6,
      end: 32.0,
      rate: 1,
      idle: { mode: 'hold', at: 31.9 },
      focal: { x: 0.5, y: 0.5 },
      mobileFocal: { x: 0.75, y: 0.5 },
      ui: { position: 'left', visible: true },
      effects: { mist: 0.35, light: 0.8, scrim: 0.45, ripples: true },
      poster: posterComplete,
      next: [],
    },
  },
}

/** The order the film visits its rest states in. Going right is forwards. */
export const restOrder: RestStateId[] = [
  'LOADING',
  'SERVICE_IDLE',
  'DATE_IDLE',
  'TIME_IDLE',
  'DETAILS_IDLE',
  'CONFIRMING',
  'COMPLETE_IDLE',
]

const STORAGE_KEY = 'kohlol.flow.manifest'

/**
 * The manifest in force: the default, or in development the one the playground
 * saved. A saved manifest only overrides numbers and positions; media URLs
 * always come from the build.
 */
export function loadManifest(): MediaManifest {
  if (!import.meta.env.DEV) return defaultManifest
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaultManifest
    const saved = JSON.parse(raw) as Partial<MediaManifest>
    if (saved.version !== defaultManifest.version || !saved.states) return defaultManifest
    const states = { ...defaultManifest.states }
    for (const id of Object.keys(states) as CinematicStateId[]) {
      const override = saved.states[id]
      if (override) states[id] = { ...states[id], ...override, poster: states[id].poster } as CinematicState
    }
    return {
      ...defaultManifest,
      jumpCrossfade: saved.jumpCrossfade ?? defaultManifest.jumpCrossfade,
      states,
    }
  } catch {
    return defaultManifest
  }
}

export function saveManifest(manifest: MediaManifest): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(manifest))
}

export function clearSavedManifest(): void {
  window.localStorage.removeItem(STORAGE_KEY)
}
