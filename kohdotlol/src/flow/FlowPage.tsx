import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { resolveAdapter } from './booking/adapter'
import type { BookingStep } from './booking/types'
import { useBooking } from './booking/useBooking'
import { BookingContainer } from './booking/ui/BookingContainer'
import { CinematicStage } from './cinematic/CinematicStage'
import { LoadingExperience } from './cinematic/LoadingExperience'
import { SpatialEffects } from './cinematic/SpatialEffects'
import { useCinematicEngine } from './cinematic/useCinematicEngine'
import { loadManifest, type RestStateId } from './config/timeline'
import { ExperienceControls } from './experience/ExperienceControls'
import { usePreferences } from './experience/preferences'
import { createSound } from './experience/sound'
import type { SoundApi } from './experience/types'
import { WaterfallProgress } from './experience/WaterfallProgress'
import './flow.css'

/**
 * The director. It is the only place that knows both halves: it reads the
 * booking engine and tells the cinematic engine where to be. Booking never
 * waits on the film; the film never decides anything about booking.
 */

const REST_FOR_STEP: Record<BookingStep, RestStateId> = {
  service: 'SERVICE_IDLE',
  date: 'DATE_IDLE',
  time: 'TIME_IDLE',
  details: 'DETAILS_IDLE',
  done: 'COMPLETE_IDLE',
}

const STEP_ORDER: BookingStep[] = ['service', 'date', 'time', 'details', 'done']

/**
 * PROTOTYPE: the work cube beside the slab. Development and Netlify deploy
 * previews only (VITE_WORK_CUBE in netlify.toml); production builds drop it,
 * clips and all.
 */
const WorkCube =
  import.meta.env.DEV || import.meta.env.VITE_WORK_CUBE === '1' ? lazy(() => import('./showcase/WorkCube')) : null

/** How long the cube may hold the door while the film buffers. Booking is never blocked longer. */
const MEDIA_PATIENCE_MS = 6000
/** First visit only: long enough to read the wordmark. */
const FIRST_VISIT_HOLD_MS = 1400

/** The Enter screen is shown at most once per browser session. */
const ENTERED_KEY = 'kohlol.flow.entered'

function enteredThisSession(): boolean {
  try {
    return window.sessionStorage.getItem(ENTERED_KEY) !== null
  } catch {
    return false
  }
}

export default function FlowPage() {
  const manifest = useMemo(loadManifest, [])
  const adapter = useMemo(resolveAdapter, [])
  const booking = useBooking(adapter)
  const prefsApi = usePreferences()
  const { prefs, reducedMotion, askFirst } = prefsApi

  // Decided once per visit: has this browser seen the cube open before?
  const [returning] = useState(prefs.seenIntro)
  const [started, setStarted] = useState(false)
  const [awake, setAwake] = useState(false)
  const [patienceOver, setPatienceOver] = useState(false)
  const [heldLongEnough, setHeldLongEnough] = useState(returning)
  const [enterScreen] = useState(() => !enteredThisSession())
  const [entered, setEntered] = useState(false)

  // A returning visitor gets the awakening at the fast pace; after that, their own setting.
  const pace = !awake && returning ? 'fast' : prefs.pace
  const { engine, snapshot } = useCinematicEngine(manifest, { pace, reducedMotion, enterScreen })

  const { state } = booking
  // Skip the film: one panel, the picture parks on the still pool, no journeys.
  const express = prefs.express

  /* ---------- the door: open when booking is ready and the film is, or we stop waiting ---------- */

  // The video plays by itself wherever it may. The door waits for a click only when the browser
  // refuses to play without one, or the system asks for less motion and the visitor has not chosen.
  const asking = !started && !entered && (askFirst || (enterScreen && snapshot.media === 'blocked'))

  useEffect(() => {
    if (asking) return
    const patience = window.setTimeout(() => setPatienceOver(true), MEDIA_PATIENCE_MS)
    const hold = window.setTimeout(() => setHeldLongEnough(true), FIRST_VISIT_HOLD_MS)
    return () => {
      window.clearTimeout(patience)
      window.clearTimeout(hold)
    }
  }, [asking])

  const bookingSettled = state.boot !== 'loading'
  const mediaSettled = snapshot.media !== 'pending' || patienceOver

  useEffect(() => {
    if (!started && !asking && bookingSettled && mediaSettled && heldLongEnough) setStarted(true)
  }, [started, asking, bookingSettled, mediaSettled, heldLongEnough])

  const loadProgress = Math.min(1, snapshot.loadProgress * 0.75 + (bookingSettled ? 0.25 : 0))

  const setVideo = useCallback(
    (on: boolean) => {
      if (on) engine.start() // inside the click that asked for it
      prefsApi.set({ motion: on ? 'full' : 'reduced', motionChosen: true })
    },
    [engine, prefsApi],
  )

  const enter = useCallback(
    (withVideo: boolean) => {
      try {
        window.sessionStorage.setItem(ENTERED_KEY, '1')
      } catch {
        // No storage: the choice still holds for this page.
      }
      setVideo(withVideo)
      setEntered(true)
      setHeldLongEnough(true) // the wordmark has been read
    },
    [setVideo],
  )

  /* ---------- booking decides where the film should rest ---------- */

  const target: RestStateId = !started
    ? 'LOADING'
    : state.submit === 'sending'
      ? 'CONFIRMING'
      : express && state.step !== 'done'
        ? 'DETAILS_IDLE'
        : REST_FOR_STEP[state.step]

  useEffect(() => {
    let live = true
    void engine.goTo(target, { instant: express }).then(() => {
      if (live && target !== 'LOADING') setAwake(true)
    })
    return () => {
      live = false
    }
  }, [engine, target, express])

  // On one panel the booking engine still walks its steps (it only sends from
  // details): move it forward as soon as each part is filled in.
  useEffect(() => {
    if (!express || state.boot !== 'ready' || state.step === 'done' || state.submit === 'sending') return
    if (booking.canContinue) booking.actions.next()
  }, [express, state, booking])

  const setExpress = useCallback((on: boolean) => prefsApi.set({ express: on }), [prefsApi])

  useEffect(() => {
    if (awake && !prefs.seenIntro) prefsApi.set({ seenIntro: true })
  }, [awake, prefs.seenIntro, prefsApi])

  const skip = useCallback(() => engine.skip(), [engine])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && snapshot.phase === 'transition') skip()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [skip, snapshot.phase])

  /* ---------- sound follows the place; silent until asked ---------- */

  const soundRef = useRef<SoundApi | null>(null)
  if (soundRef.current === null) soundRef.current = createSound()
  const sound = soundRef.current

  useEffect(() => () => sound.destroy(), [sound])

  const scene =
    snapshot.state === 'LOADING'
      ? 'void'
      : snapshot.state === 'FINAL_REVEAL' || snapshot.state === 'COMPLETE_IDLE'
        ? 'garden'
        : 'water'
  useEffect(() => sound.setScene(scene), [sound, scene])

  const setSound = useCallback(
    (on: boolean) => {
      sound.setEnabled(on) // inside the click that asked for it
      prefsApi.set({ sound: on })
    },
    [sound, prefsApi],
  )

  const lastStep = useRef(state.step)
  useEffect(() => {
    const before = STEP_ORDER.indexOf(lastStep.current)
    const after = STEP_ORDER.indexOf(state.step)
    lastStep.current = state.step
    if (after === before) return
    if (state.step === 'done') sound.cue('bloom')
    else if (!express) sound.cue(after > before ? 'advance' : 'back')
  }, [sound, state.step, express])

  useEffect(() => {
    if (state.submit === 'failed') sound.cue('error')
  }, [sound, state.submit])

  /* ---------- what is on screen ---------- */

  // The container shows only once the film has reached (or nearly reached) the place this step lives in.
  const uiVisible = started && snapshot.uiVisible && snapshot.target === target
  const uiPosition = manifest.states[target].ui.position
  const loadingPhase = asking ? 'enter' : !started ? 'loading' : !awake ? 'awakening' : 'done'

  return (
    <div
      className="flow"
      data-state={snapshot.state}
      data-phase={snapshot.phase}
      data-media={snapshot.media}
      data-ui={uiVisible ? 'shown' : 'hidden'}
      data-ui-position={uiPosition}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
    >
      <SpatialEffects snapshot={snapshot} manifest={manifest} reducedMotion={reducedMotion}>
        <CinematicStage engine={engine} manifest={manifest} />
      </SpatialEffects>

      <main className="flow-main">
        <h1 className="flow-wordmark">koh.lol</h1>
        <WaterfallProgress
          steps={state.steps}
          current={state.step}
          visible={uiVisible && state.step !== 'done' && !express}
          onVisit={booking.actions.goToStep}
        />
        <BookingContainer
          booking={booking}
          visible={uiVisible}
          position={uiPosition}
          onCue={sound.cue}
          express={express}
          onExpress={setExpress}
        />
        {WorkCube && (
          <Suspense fallback={null}>
            <WorkCube
              visible={uiVisible && !express}
              side={uiPosition === 'right' ? 'left' : 'right'}
              step={STEP_ORDER.indexOf(state.step)}
              reducedMotion={reducedMotion}
            />
          </Suspense>
        )}
      </main>

      {asking ? null : (
        <ExperienceControls
          prefs={prefsApi}
          onSound={setSound}
          videoOn={snapshot.media === 'pending' || snapshot.media === 'ready'}
          onVideo={setVideo}
          canSkip={started && snapshot.phase === 'transition'}
          onSkip={skip}
        />
      )}

      <LoadingExperience phase={loadingPhase} progress={loadProgress} onSkip={skip} onEnter={enter} />
    </div>
  )
}
