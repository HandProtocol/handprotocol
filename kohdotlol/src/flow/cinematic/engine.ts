/**
 * The cinematic engine: one film, addressed by time ranges, made to behave
 * like a place. Framework-free; the DOM arrives through attach().
 *
 * Layers (bottom to top, all supplied by CinematicStage):
 *   poster, posterNext   two <img>, cross-dissolved by CSS opacity transitions
 *   film                 a wrapper around the two videos; its opacity is the
 *                        film's presence over the posters (0 until ready)
 *   a, b                 two <video> on the same file. One is "active"; the
 *                        other is the spare, kept seeked and paused where it
 *                        will be needed next (the head of the current loop, or
 *                        a jump target).
 *
 * Rules the code keeps:
 *   - Forwards is one uninterrupted playback of the active layer: no seek.
 *   - A dissolve always puts the incoming layer ON TOP of a fully opaque
 *     outgoing layer and raises its opacity, so the sum never dips to black.
 *   - The film is only ever played forwards.
 *   - Whatever happens to the media, every goTo promise resolves.
 */

import type { CinematicStateId, MediaManifest, RestState, RestStateId } from '../config/timeline'
import {
  ease,
  frameSlack,
  loadFraction,
  loadNeed,
  loopTiming,
  pickSource,
  planRoute,
  posterStatus,
  posterTravelSeconds,
  rateFor,
  restPoint,
  sanitiseRate,
  travelRate,
  travelStatus,
  type Route,
} from './engineLogic'
import type { CinematicEngine, CinematicSnapshot, GoToOptions, MediaStatus, Pace } from './types'

export interface StageLayers {
  a: HTMLVideoElement
  b: HTMLVideoElement
  /** Wrapper around both videos. The engine drives its opacity (CSS eases it). */
  film: HTMLElement
  poster: HTMLImageElement
  posterNext: HTMLImageElement
}

export interface CinematicEngineOptions {
  pace?: Pace
  reducedMotion?: boolean
  /**
   * The page will offer a button when the browser refuses to play before the first journey,
   * and calls start() from it. Without one, the first tap anywhere starts the film.
   */
  enterScreen?: boolean
}

export type StageEngine = CinematicEngine & {
  /** Hand the engine its elements. Returns detach. Safe to call again after detaching. */
  attach(layers: StageLayers): () => void
}

/** Seconds over which playbackRate eases between a rest and a transition. */
const RATE_RAMP = 0.3
/** Film seconds before a held frame over which the camera slows, and the slowest it goes. */
const HOLD_APPROACH = 1
const HOLD_SLOWEST = 0.75
/** Frames past a held frame the film may stop on before it is settled back onto it (the water layer
 * draws from the frame the film is on, so a small overrun shows nothing; a large one may show the next move). */
const HOLD_OVERRUN_FRAMES = 6
/** Seconds to undo a loop dissolve when the visitor moves on in the middle of one. */
const LOOP_UNDO = 0.3
/** Seconds a loop dissolve is hurried to when a jump is waiting behind it. */
const LOOP_HURRY = 0.15
/** Must match the poster transition in stage.css. */
const POSTER_FADE_MS = 700
/** A little more than the film's own fade in stage.css (600ms). */
const FILM_FADE_MS = 650
/** ~10 Hz for time/progress-only snapshot changes. */
const EMIT_INTERVAL_MS = 100
/** No bytes for this long while loading: give up, posters carry on. */
const LOAD_STALL_MS = 30000
/** A layer that should be moving (or seeking) and is not, for this long: give up. */
const PLAY_STALL_MS = 12000
/** After a seek reports done, how long to wait for a presented frame before trusting it. */
const FRAME_GRACE_MS = 160
/** How long a browser may take to say whether it would play; no answer counts as yes. */
const ASK_MS = 500
/** The film has been seen to play: how long it may go on filling its buffer before it starts anyway. */
const PROVEN_MS = 2500
/** A jump whose second video shows no frame for this long is made on the first video instead. */
const JUMP_PATIENCE_MS = 1500

interface Layer {
  el: HTMLVideoElement
  wantPlay: boolean
  rate: number
  rateFrom: number
  rateTo: number
  rateT: number
  /** Presented-frame counter (requestVideoFrameCallback). */
  frames: number
  vfc: number
  seekTarget: number | null
  seekFrames: number
  seekDoneAt: number
  seekApplied: boolean
  opacity: number
  z: number
  hasSrc: boolean
}

type Motion =
  | { kind: 'rest' }
  | { kind: 'travel'; path: CinematicStateId[] }
  | { kind: 'jump'; target: RestStateId; bound: number }
  | { kind: 'scrub'; pending: number | null }

interface Dissolve {
  purpose: 'loop' | 'jump'
  incoming: 0 | 1
  mix: number
  duration: number
  /** 1 forwards; negative undoes it. */
  speed: number
  play: boolean
  started: boolean
}

interface PosterTravel {
  route: Route
  target: RestStateId
  startedAt: number
  duration: number
  timer: ReturnType<typeof setInterval>
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function readSaveData(): boolean {
  if (typeof navigator === 'undefined') return false
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return connection?.saveData === true
}

/**
 * Would this browser play by itself? play() refuses at once, before anything is loaded, so an
 * element with no source can be asked: nothing is downloaded and nothing moves.
 */
function askToPlay(el: HTMLVideoElement): Promise<boolean> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(true), ASK_MS)
    try {
      const attempt = el.play() as Promise<void> | undefined
      el.pause()
      if (attempt) attempt.then(() => resolve(true), (error: unknown) => resolve((error as { name?: string } | null)?.name !== 'NotAllowedError'))
      else resolve(true)
    } catch {
      resolve(true)
    }
  })
}

/**
 * Inside a tap: a muted play() then pause() is what unlocks a video element, and some browsers
 * (iOS in Low Power Mode) want it for each one. So every video on the page gets its turn, the
 * running water over the held frames (WaterLoop) included.
 */
function unlockVideos(): void {
  for (const el of document.querySelectorAll<HTMLVideoElement>('.flow video')) {
    if (!el.paused) continue
    el.muted = true
    try {
      const attempt = el.play() as Promise<void> | undefined
      attempt?.catch(() => {})
      el.pause()
    } catch {
      /* no source yet: the gesture still counts for this element */
    }
  }
}

export function createCinematicEngine(manifestIn: MediaManifest, options: CinematicEngineOptions = {}): StageEngine {
  let manifest = manifestIn
  let pace: Pace = options.pace ?? 'cinematic'
  let reduced = options.reducedMotion ?? false
  // Save-Data no longer means stills (koH wants the film on phones): it picks the lightest film instead.
  const saveData = readSaveData()
  let destroyed = false

  const wantsStatic = (): boolean => reduced

  /* ---------- snapshot ---------- */

  let snap: CinematicSnapshot = {
    state: 'LOADING',
    target: 'LOADING',
    phase: 'rest',
    progress: 1,
    uiVisible: manifest.states.LOADING.ui.visible,
    media: wantsStatic() ? 'static' : 'pending',
    loadProgress: wantsStatic() ? 1 : 0,
    proven: false,
    time: manifest.states.LOADING.start,
  }
  let draft: CinematicSnapshot = { ...snap }
  let dirty = false
  let lastEmit = 0
  const listeners = new Set<() => void>()

  function publish(): void {
    if (!dirty) return
    dirty = false
    lastEmit = now()
    snap = { ...draft }
    for (const listener of Array.from(listeners)) listener()
  }

  function commit(patch: Partial<CinematicSnapshot>, immediate = false): void {
    let discrete = false
    for (const key of Object.keys(patch) as (keyof CinematicSnapshot)[]) {
      const value = patch[key]
      if (value === undefined || draft[key] === value) continue
      ;(draft as unknown as Record<string, unknown>)[key] = value
      dirty = true
      if (key !== 'time' && key !== 'progress') discrete = true
    }
    if (dirty && (discrete || immediate || now() - lastEmit >= EMIT_INTERVAL_MS)) publish()
  }

  /* ---------- the one outstanding goTo ---------- */

  let pendingResolve: (() => void) | null = null
  function resolvePending(): void {
    const resolve = pendingResolve
    pendingResolve = null
    if (resolve) resolve()
  }

  /* ---------- machine state ---------- */

  let els: StageLayers | null = null
  let layers: [Layer, Layer] | null = null
  let active: 0 | 1 = 0
  /** The state the active picture is in, and whether it is resting there. Also kept up in poster mode. */
  let activeState: CinematicStateId = 'LOADING'
  let activeAtRest = true
  let motion: Motion = { kind: 'rest' }
  let dissolve: Dissolve | null = null
  let queued: { target: RestStateId; instant: boolean } | null = null
  let posterTravel: PosterTravel | null = null

  let chosenSrc: string | null = null
  let asked = false
  let provenAt = 0
  let filmShownAt = 0
  let filmLoaded = false
  let sawCanPlayThrough = false
  let takeoverBusy = false
  let hidden = typeof document !== 'undefined' ? document.hidden : false
  let raf = 0
  let lastStep = 0
  /** Film seconds the next painted frame will be ahead of now: a held frame is stopped this early, not one frame late. */
  let frameAhead = 0
  let frameAvg = 1 / 60
  /** A held frame just arrived at: checked once the film has paused, and put right if it ran past. */
  let holdCheck: RestStateId | null = null
  let reseating = false
  let lastLoadChange = 0
  let lastBuffered = -1
  let lastAdvanceAt = 0
  let lastAdvanceTime = -1
  let waitingSince = 0
  let disposers: (() => void)[] = []

  const hasVfc = typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype

  /* ---------- posters ---------- */

  let posterFront: 0 | 1 = 0
  let posterUrl: string | null = null
  let posterToken = 0

  function posterImgs(): [HTMLImageElement, HTMLImageElement] | null {
    return els ? [els.poster, els.posterNext] : null
  }

  function posterFor(id: CinematicStateId): string {
    return manifest.states[id]?.poster ?? ''
  }

  function showPoster(url: string, animate = true): void {
    const imgs = posterImgs()
    if (!imgs || !url || url === posterUrl) return
    const token = ++posterToken
    if (posterUrl === null || !animate) {
      posterUrl = url
      const front = imgs[posterFront]
      const back = imgs[posterFront === 0 ? 1 : 0]
      front.src = url
      // at once: the first still replaces the same one from index.html, and a fade would show black between
      front.style.transition = 'none'
      front.style.zIndex = '1'
      front.style.opacity = '1'
      back.style.zIndex = '0'
      back.style.opacity = '0'
      void front.offsetWidth
      front.style.transition = ''
      return
    }
    posterUrl = url
    const from = imgs[posterFront]
    const nextIndex: 0 | 1 = posterFront === 0 ? 1 : 0
    const to = imgs[nextIndex]
    to.style.opacity = '0'
    to.src = url
    const go = (): void => {
      if (token !== posterToken || !els) return
      from.style.zIndex = '0'
      to.style.zIndex = '1'
      to.style.opacity = '1'
      posterFront = nextIndex
      setTimeout(() => {
        if (token === posterToken) from.style.opacity = '0'
      }, POSTER_FADE_MS + 50)
    }
    if (typeof to.decode === 'function') to.decode().then(go, go)
    else go()
  }

  /* ---------- layers ---------- */

  function makeLayer(el: HTMLVideoElement): Layer {
    return {
      el,
      wantPlay: false,
      rate: 1,
      rateFrom: 1,
      rateTo: 1,
      rateT: 1,
      frames: 0,
      vfc: 0,
      seekTarget: null,
      seekFrames: 0,
      seekDoneAt: 0,
      seekApplied: false,
      opacity: -1,
      z: -1,
      hasSrc: false,
    }
  }

  function dressVideo(el: HTMLVideoElement): void {
    el.muted = true
    el.defaultMuted = true
    el.playsInline = true
    el.controls = false
    el.loop = false
    el.autoplay = true // the engine pauses each video on the frame it wants (see prove and finishTakeover)
    el.preload = 'auto'
    el.disablePictureInPicture = true
    el.setAttribute('muted', '')
    el.setAttribute('playsinline', '')
    el.setAttribute('webkit-playsinline', '')
    el.setAttribute('disableremoteplayback', '')
    el.setAttribute('tabindex', '-1')
    el.setAttribute('aria-hidden', 'true')
  }

  function setRate(layer: Layer, rate: number, ramp: boolean): void {
    const to = sanitiseRate(rate)
    if (Math.abs(layer.rateTo - to) < 0.001 && (ramp || layer.rateT >= 1)) return
    if (!ramp || layer.el.paused) {
      layer.rateFrom = layer.rateTo = layer.rate = to
      layer.rateT = 1
      applyRate(layer)
      return
    }
    layer.rateFrom = layer.rate
    layer.rateTo = to
    layer.rateT = 0
  }

  function applyRate(layer: Layer): void {
    if (Math.abs(layer.el.playbackRate - layer.rate) > 0.004) {
      try {
        layer.el.playbackRate = layer.rate
      } catch {
        /* out-of-range rate: keep the old one */
      }
    }
  }

  function advanceRate(layer: Layer, dt: number): void {
    if (layer.rateT >= 1) return
    layer.rateT = Math.min(1, layer.rateT + dt / RATE_RAMP)
    layer.rate = layer.rateFrom + (layer.rateTo - layer.rateFrom) * ease(layer.rateT)
    applyRate(layer)
  }

  function seekLayer(layer: Layer, time: number): void {
    layer.seekTarget = time
    layer.seekFrames = layer.frames
    layer.seekDoneAt = 0
    layer.seekApplied = false
    applySeek(layer)
  }

  function applySeek(layer: Layer): void {
    if (layer.seekTarget === null || layer.seekApplied || !layer.hasSrc) return
    if (layer.el.readyState < 1) return // no metadata yet; step() retries
    layer.seekApplied = true
    if (Math.abs(layer.el.currentTime - layer.seekTarget) < 0.002 && !layer.el.seeking && layer.el.readyState >= 2) {
      layer.seekDoneAt = now() - FRAME_GRACE_MS // already there with a frame
      return
    }
    try {
      layer.el.currentTime = layer.seekTarget
    } catch {
      layer.seekApplied = false
    }
  }

  /** True once the layer's last seek has landed and a frame for it has been presented. */
  function settled(layer: Layer): boolean {
    if (layer.seekTarget === null) return layer.el.readyState >= 2
    if (!layer.seekApplied) {
      applySeek(layer)
      if (!layer.seekApplied) return false
    }
    if (layer.el.seeking || layer.el.readyState < 2) return false
    const t = now()
    if (layer.seekDoneAt === 0) layer.seekDoneAt = t
    if (hasVfc && layer.frames > layer.seekFrames) return true
    return t - layer.seekDoneAt >= FRAME_GRACE_MS
  }

  function syncPlay(layer: Layer): void {
    const should = layer.wantPlay && !hidden && draft.media === 'ready' && motion.kind !== 'scrub'
    const el = layer.el
    if (should && el.paused && !el.ended) {
      const attempt = el.play()
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch((error: unknown) => {
          const name = (error as { name?: string } | null)?.name
          if (name === 'AbortError') return // superseded by a pause or a seek: normal
          if (!layers || (layers[0] !== layer && layers[1] !== layer)) return
          // Autoplay refused (iOS Low Power Mode, a strict browser setting): posters until the first tap.
          if (name === 'NotAllowedError') block()
          else fail()
        })
      }
    } else if (!should && !el.paused) {
      el.pause()
    }
  }

  function paint(): void {
    if (!layers) return
    for (const index of [0, 1] as const) {
      const layer = layers[index]
      let opacity: number
      let z: number
      if (dissolve && dissolve.purpose === 'jump') {
        // Going back: the outgoing picture fades off the still of the place ahead (already under it),
        // and the incoming film stays hidden until it takes over on that same frame. A film just seeked
        // can show a stray frame for a moment; it is never seen.
        if (index === dissolve.incoming) {
          opacity = 0
          z = 0
        } else {
          opacity = 1 - ease(dissolve.mix)
          z = 1
        }
      } else if (dissolve) {
        if (index === dissolve.incoming) {
          opacity = ease(dissolve.mix)
          z = 2
        } else {
          opacity = 1
          z = 1
        }
      } else {
        opacity = index === active ? 1 : 0
        z = index === active ? 1 : 0
      }
      if (layer.opacity !== opacity) {
        layer.opacity = opacity
        layer.el.style.opacity = String(opacity)
      }
      if (layer.z !== z) {
        layer.z = z
        layer.el.style.zIndex = String(z)
      }
    }
  }

  function restOf(id: CinematicStateId): RestState | null {
    const state = manifest.states[id]
    return state && state.kind === 'rest' ? state : null
  }

  /* ---------- loading ---------- */

  function bufferedEnd(el: HTMLVideoElement): number {
    const ranges = el.buffered
    let end = 0
    for (let i = 0; i < ranges.length; i++) {
      // the range that runs from the start of the film
      if (ranges.start(i) <= 0.3 + end) end = Math.max(end, ranges.end(i))
    }
    return end
  }

  function loadFilm(): void {
    if (!els || !layers || draft.media !== 'pending') return
    if (!asked && !gestured) {
      // Ask before loading: a refusal found now can be put to the visitor before the opening
      // has gone by as stills, and before the film is downloaded.
      asked = true
      void askToPlay(layers[active].el).then((allowed) => {
        if (destroyed || draft.media !== 'pending') return
        if (allowed || gestured) loadFilm()
        else block()
      })
      return
    }
    if (chosenSrc === null) {
      const shortSide = saveData ? 0 : Math.min(window.innerWidth || 0, window.innerHeight || 0) || 720
      const probe = layers[0].el
      const source = pickSource(manifest.sources, shortSide, (type) => probe.canPlayType(type) !== '')
      if (!source) {
        fail()
        return
      }
      chosenSrc = source.src
    }
    const first = layers[active]
    if (!first.hasSrc) {
      first.el.src = chosenSrc
      first.hasSrc = true
    }
    lastLoadChange = now()
    lastBuffered = -1
    if (!draft.proven) prove(first)
    checkLoad()
  }

  /**
   * The film's first play(), still under its poster. An iPhone fetches only the file's header until
   * it is asked to play, so waiting for the film to load before playing it waits for ever. As soon as
   * it moves ('playing') it is put back on its first frame, and the rest of the opening loads there.
   */
  function prove(layer: Layer): void {
    try {
      const attempt = layer.el.play() as Promise<void> | undefined
      attempt?.catch((error: unknown) => {
        if ((error as { name?: string } | null)?.name !== 'NotAllowedError') return // a pause or a seek; a broken film has its own event
        if (draft.media === 'pending' && !draft.proven && layers?.[active] === layer) block()
      })
    } catch {
      /* the page offers Enter, and then moves on without the film */
    }
  }

  function onPlaying(layer: Layer): void {
    if (draft.media !== 'pending' || draft.proven || !layers || layers[active] !== layer) return
    provenAt = now()
    commit({ proven: true })
    if (takeoverBusy) return // already on its way to the rest frame
    layer.el.pause()
    showFirstFrame(layer)
    checkLoad()
  }

  /** Stand on the frame the poster shows. */
  function showFirstFrame(layer: Layer): void {
    const rest = restOf(draft.target)
    if (!rest || !layer.el.paused || layer.el.readyState < 1) return
    try {
      layer.el.currentTime = restPoint(rest)
    } catch {
      /* the poster is the same picture */
    }
  }

  function checkLoad(): void {
    if (!layers || draft.media !== 'pending') return
    const layer = layers[active]
    if (!layer.hasSrc) return
    const el = layer.el
    if (!filmLoaded) {
      const need = loadNeed(manifest)
      const end = bufferedEnd(el)
      if (end !== lastBuffered) {
        lastBuffered = end
        lastLoadChange = now()
      }
      const waitedEnough = draft.proven && el.readyState >= 3 && now() - provenAt > PROVEN_MS
      const enough = end >= need - 0.05 || sawCanPlayThrough || waitedEnough || (el.duration > 0 && end >= el.duration - 0.1)
      if (el.readyState >= 2 && enough) {
        filmLoaded = true
      } else {
        commit({ loadProgress: Math.min(0.99, Math.round(loadFraction(end, need) * 100) / 100) })
        if (!hidden && now() - lastLoadChange > LOAD_STALL_MS) stalled()
        return
      }
    }
    tryTakeover()
  }

  /** The film is loaded: put the active layer on the current rest frame, then fade it in over the matching poster. */
  function tryTakeover(): void {
    if (!layers || !els || !filmLoaded || draft.media !== 'pending' || posterTravel || takeoverBusy) return
    const rest = restOf(draft.target)
    if (!rest) return
    takeoverBusy = true
    const layer = layers[active]
    layer.wantPlay = false
    layer.el.pause()
    seekLayer(layer, restPoint(rest))
    waitingSince = now()
  }

  function finishTakeover(): void {
    if (!layers || !els) return
    takeoverBusy = false
    const spare = layers[active === 0 ? 1 : 0]
    if (!spare.hasSrc && chosenSrc) {
      // Only now, so the second element reads what the first already fetched instead of racing it.
      spare.el.src = chosenSrc
      spare.el.pause() // it waits its turn, whatever its autoplay attribute says
      spare.hasSrc = true
    }
    dissolve = null
    queued = null
    commit({ media: 'ready', loadProgress: 1 })
    els.film.style.opacity = '1'
    filmShownAt = now()
    lastAdvanceAt = now()
    enterRest(draft.target)
    paint()
  }

  /* ---------- autoplay refused: posters, and the film starts on the first tap ---------- */

  // A tap, click or key the page has seen. Before one, a refused play() or a load that never
  // starts is most likely the browser waiting for a gesture (iOS Low Power Mode does both).
  let gestured = false
  let gestureOff: (() => void) | null = null
  // The events a browser counts as a user activation (pointerup and touchend for touch, click, keydown).
  const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const

  function armGesture(): void {
    if (gestureOff || typeof document === 'undefined') return
    const onGesture = (event: Event): void => {
      if (event instanceof KeyboardEvent && (event.key === 'Tab' || event.key === 'Shift')) return
      // The video control answers for itself: its click turns the film on, not on and off again.
      if (event.target instanceof Element && event.target.closest('[data-video-toggle]')) return
      gestured = true
      if (draft.media === 'blocked') unblock()
      disarmGesture()
    }
    for (const type of GESTURES) document.addEventListener(type, onGesture, { capture: true, passive: true })
    gestureOff = () => {
      for (const type of GESTURES) document.removeEventListener(type, onGesture, { capture: true })
    }
  }

  function disarmGesture(): void {
    gestureOff?.()
    gestureOff = null
  }

  /** The browser will not play (or load) the film by itself yet: posters stand in until the Enter button or the next tap. */
  function block(): void {
    if (destroyed || (draft.media !== 'pending' && draft.media !== 'ready')) return
    const wasReady = draft.media === 'ready'
    commit({ media: 'blocked', loadProgress: 1 })
    toPosters(wasReady)
    publish()
    if (!options.enterScreen || gestured || draft.target !== 'LOADING') armGesture()
  }

  /** Inside the tap: unlock the videos, then load as usual. From any state in which posters stand in. */
  function unblock(): void {
    if (destroyed || draft.media === 'ready') return
    if (draft.media === 'pending' && draft.proven) return // on its way already
    if (draft.media === 'failed') {
      // a fresh try: setting the source again is what clears the element's error
      filmLoaded = false
      sawCanPlayThrough = false
      if (layers) for (const layer of layers) layer.hasSrc = false
    }
    unlockVideos()
    lastLoadChange = now()
    commit({ media: 'pending', loadProgress: filmLoaded ? 1 : 0 })
    if (els) loadFilm()
    publish()
  }

  /** Loading went nowhere. Before any tap that may be the browser waiting for one; after a tap it is a real failure. */
  function stalled(): void {
    if (gestured) fail()
    else block()
  }

  function fail(): void {
    if (draft.media === 'failed' || destroyed) return
    const wasReady = draft.media === 'ready'
    commit({ media: 'failed', loadProgress: 1 })
    toPosters(wasReady)
  }

  /** Leave the film for posters. Anything in flight settles where it was heading. */
  function toPosters(wasReady: boolean): void {
    takeoverBusy = false
    if (els) els.film.style.opacity = '0'
    if (layers) {
      for (const layer of layers) {
        layer.wantPlay = false
        layer.el.pause() // paused or not: this also calls off an autoplay still to come
      }
    }
    dissolve = null
    const next = queued
    queued = null
    showPoster(posterFor(draft.target))
    if (wasReady) {
      motion = { kind: 'rest' }
      settleSnapshot(draft.target)
      resolvePending()
    }
    if (next) void posterGoTo(next.target, next.instant, null)
  }

  /* ---------- settling ---------- */

  function settleSnapshot(target: RestStateId): void {
    const state = manifest.states[target]
    activeState = target
    activeAtRest = true
    commit({
      state: target,
      target,
      phase: 'rest',
      progress: 1,
      uiVisible: state ? state.ui.visible : false,
      time: draft.media === 'ready' && layers ? layers[active].el.currentTime : state ? state.start : 0,
    }, true)
  }

  /** The active layer is inside the target's range (or on its frame): rest there. No seek of the active layer. */
  function enterRest(target: RestStateId): void {
    motion = { kind: 'rest' }
    const rest = restOf(target)
    holdCheck = !reseating && rest?.idle.mode === 'hold' ? target : null
    reseating = false
    if (layers && rest && draft.media === 'ready') {
      const layer = layers[active]
      const spare = layers[active === 0 ? 1 : 0]
      const timing = loopTiming(rest)
      const slack = frameSlack(manifest)
      if (rest.idle.mode === 'hold') layer.wantPlay = layer.el.currentTime < rest.idle.at - slack - frameAhead
      else layer.wantPlay = timing.loops
      setRate(layer, rateFor(rest, pace), true)
      if (!dissolve) {
        spare.wantPlay = false
        if (timing.loops) seekLayer(spare, rest.start)
      }
      lastAdvanceAt = now()
    }
    if (queued && !dissolve) {
      // A newer request was waiting: this was only a stop on its way, not a settling.
      activeState = target
      activeAtRest = true
      runQueued()
      return
    }
    settleSnapshot(target)
    resolvePending()
  }

  function runQueued(): void {
    if (!queued || dissolve) return
    const next = queued
    queued = null
    startMotion(next.target, next.instant)
  }

  /* ---------- starting a move (film) ---------- */

  function startMotion(target: RestStateId, instant: boolean): void {
    if (!layers) return
    queued = null
    const layer = layers[active]
    const time = layer.el.currentTime

    // A jump still waiting on its seek can simply be dropped.
    if (dissolve && dissolve.purpose === 'jump' && !dissolve.started) {
      layers[dissolve.incoming].wantPlay = false
      dissolve = null
    }
    // One that is already dissolving finishes first (well under a second); the latest request waits.
    if (dissolve && dissolve.purpose === 'jump') {
      queued = { target, instant }
      // Back again while going back: the card stays (it already shows the step asked for). Anything else waits unseen.
      const earlier = (manifest.states[target]?.start ?? 0) < (manifest.states[activeState]?.start ?? 0)
      commit({ target, uiVisible: earlier && draft.uiVisible && !!restOf(target)?.ui.visible })
      return
    }

    const route = planRoute(manifest, { from: activeState, atRest: activeAtRest, target, time, instant })
    switch (route.kind) {
      case 'none':
      case 'stay':
        enterRest(target)
        return
      case 'relabel': {
        const rest = restOf(target)
        if (rest) setRate(layer, rateFor(rest, pace), true)
        if (motion.kind !== 'rest') motion = { kind: 'rest' }
        settleSnapshot(target)
        resolvePending()
        return
      }
      case 'forward': {
        const from = manifest.states[activeState]
        const path = !activeAtRest && from && from.kind === 'transition' ? [activeState, ...route.path] : route.path
        beginTravel(path, target)
        return
      }
      case 'jump':
        beginJump(target)
        return
    }
  }

  function beginTravel(path: CinematicStateId[], target: RestStateId): void {
    if (!layers) return
    const layer = layers[active]
    const spare = layers[active === 0 ? 1 : 0]
    if (dissolve && dissolve.purpose === 'loop') {
      // Mid loop-dissolve: the outgoing layer is the one further along, so it carries on; the head fades back out.
      dissolve.speed = -dissolve.duration / LOOP_UNDO
    } else {
      spare.wantPlay = false
    }
    motion = { kind: 'travel', path }
    activeAtRest = false
    layer.wantPlay = true
    lastAdvanceAt = now()
    // The poster underneath is made ready for the place ahead, but not while the film is still fading
    // in over it: the next place would show through.
    const fading = filmShownAt + FILM_FADE_MS - now()
    if (fading <= 0) showPoster(posterFor(target), false)
    else {
      setTimeout(() => {
        if (draft.media === 'ready' && draft.target === target) showPoster(posterFor(target), false)
      }, fading)
    }
    const status = travelStatus(manifest, path, layer.el.currentTime)
    activeState = status.state
    setRate(layer, travelRate(manifest, path, layer.el.currentTime, pace), true)
    commit({ target, state: status.state, phase: 'transition', progress: status.progress, uiVisible: status.uiVisible })
  }

  function beginJump(target: RestStateId): void {
    if (!layers) return
    // Going back: the card stays and only its contents change, so the two pictures dissolving behind it never stand alone.
    commit({ target, state: target, phase: 'transition', progress: 0, uiVisible: !!restOf(target)?.ui.visible })
    if (dissolve) {
      // A loop dissolve owns the spare layer: hurry it, then jump.
      if (dissolve.speed > 0) dissolve.speed = Math.max(dissolve.speed, dissolve.duration / LOOP_HURRY)
      queued = { target, instant: true }
      return
    }
    const rest = restOf(target)
    if (!rest) return
    const layer = layers[active]
    const incoming: 0 | 1 = active === 0 ? 1 : 0
    const spare = layers[incoming]
    const from = manifest.states[activeState]
    let bound = manifest.duration
    if (activeAtRest && from) bound = from.end
    else if (motion.kind === 'travel') bound = manifest.states[motion.path[motion.path.length - 1]]?.end ?? bound
    else if (motion.kind === 'jump') bound = motion.bound
    spare.wantPlay = false
    spare.el.poster = rest.poster // should it be shown before it has a frame, it shows the right one
    seekLayer(spare, restPoint(rest))
    setRate(spare, rateFor(rest, pace), false)
    motion = { kind: 'jump', target, bound }
    dissolve = {
      purpose: 'jump',
      incoming,
      mix: 0,
      duration: Math.max(0.05, manifest.jumpCrossfade),
      speed: 1,
      play: loopTiming(rest).loops,
      started: false,
    }
    waitingSince = now()
    showPoster(posterFor(target), false)
    // the outgoing picture keeps doing what it was doing until it is covered
    if (layer.el.currentTime >= bound - frameSlack(manifest)) layer.wantPlay = false
  }

  /** The second video will not show a frame (a phone may allow only one): cut to the place on the first. */
  function jumpInPlace(target: RestStateId): void {
    if (!layers || !dissolve) return
    layers[dissolve.incoming].wantPlay = false
    dissolve = null
    const rest = restOf(target)
    if (rest) seekLayer(layers[active], restPoint(rest))
    enterRest(target)
  }

  function completeDissolve(): void {
    if (!layers || !dissolve) return
    const done = dissolve
    const old = layers[active]
    active = done.incoming
    dissolve = null
    old.wantPlay = false
    if (!old.el.paused) old.el.pause()
    lastAdvanceAt = now()
    if (done.purpose === 'jump') {
      enterRest(motion.kind === 'jump' ? motion.target : draft.target)
      return
    }
    const rest = restOf(activeState)
    if (rest && motion.kind === 'rest') seekLayer(old, rest.start)
    runQueued()
  }

  function cancelDissolve(): void {
    if (!layers || !dissolve) return
    const incoming = layers[dissolve.incoming]
    dissolve = null
    incoming.wantPlay = false
    if (!incoming.el.paused) incoming.el.pause()
    incoming.seekTarget = null
    const rest = restOf(activeState)
    if (rest && motion.kind === 'rest' && activeAtRest && loopTiming(rest).loops) seekLayer(incoming, rest.start)
    runQueued()
  }

  /* ---------- the frame step (film) ---------- */

  function step(stamp: number): void {
    const dt = Math.min(0.1, Math.max(0, (stamp - lastStep) / 1000))
    lastStep = stamp
    if (dt > 0) frameAvg += (dt - frameAvg) * 0.25
    frameAhead = layers ? Math.min(0.2, layers[active].el.playbackRate * frameAvg) : 0
    if (!els || !layers || hidden) return

    if (draft.media === 'pending') {
      if (takeoverBusy) {
        if (settled(layers[active])) finishTakeover()
        else if (now() - waitingSince > PLAY_STALL_MS) fail()
      } else {
        checkLoad()
      }
      return
    }
    if (draft.media !== 'ready') return

    const layer = layers[active]
    const spare = layers[active === 0 ? 1 : 0]
    const slack = frameSlack(manifest)

    if (motion.kind === 'scrub') {
      if (motion.pending !== null && !layer.el.seeking) {
        const to = motion.pending
        motion.pending = null
        try {
          layer.el.currentTime = to
        } catch {
          /* not seekable yet */
        }
      }
      syncPlay(layer)
      syncPlay(spare)
      paint()
      return
    }

    advanceRate(layer, dt)
    advanceRate(spare, dt)

    if (dissolve) {
      const incoming = layers[dissolve.incoming]
      if (dissolve.speed > 0) {
        if (dissolve.started || settled(incoming)) {
          if (!dissolve.started) {
            dissolve.started = true
            incoming.wantPlay = dissolve.play
          }
          dissolve.mix += (dt * dissolve.speed) / dissolve.duration
        } else if (dissolve.purpose === 'jump' && motion.kind === 'jump' && now() - waitingSince > JUMP_PATIENCE_MS) {
          jumpInPlace(motion.target)
          return
        } else if (now() - waitingSince > PLAY_STALL_MS) {
          fail()
          return
        }
      } else {
        dissolve.mix += (dt * dissolve.speed) / dissolve.duration
      }
      if (dissolve.mix >= 1) completeDissolve()
      else if (dissolve.mix <= 0 && dissolve.speed < 0) cancelDissolve()
    }

    // completeDissolve may have swapped the layers
    const current = layers[active]
    const other = layers[active === 0 ? 1 : 0]
    const time = current.el.currentTime

    if (motion.kind === 'travel') {
      const path = motion.path
      const target = path[path.length - 1] as RestStateId
      const status = travelStatus(manifest, path, time)
      activeState = status.state
      current.wantPlay = true
      // A held frame is stopped a frame early: pausing on the frame after it showed the camera moved on.
      const rest = restOf(target)
      const holdAt = rest && rest.idle.mode === 'hold' ? rest.idle.at : Number.POSITIVE_INFINITY
      // The camera eases into a held frame over its last film second instead of halting at full speed:
      // gentler, and a stalled frame then carries it much less far past the mark. Quarter steps keep
      // playbackRate changes few (each one can cost a phone a frame).
      let rate = travelRate(manifest, path, time, pace)
      const remaining = holdAt - time
      const approaching = remaining < HOLD_APPROACH
      if (approaching) rate = Math.min(rate, Math.max(HOLD_SLOWEST, Math.ceil((remaining / HOLD_APPROACH) * rate * 4) / 4))
      // set at once on the approach: the usual 0.3 s ramp is longer than the whole approach at full speed
      setRate(current, rate, !approaching)
      if (status.arrived || time + frameAhead >= holdAt - slack || current.el.ended || time >= manifest.duration - slack) {
        enterRest(target)
      } else {
        commit({ state: status.state, phase: 'transition', progress: status.progress, uiVisible: status.uiVisible, time })
      }
    } else if (motion.kind === 'jump') {
      // `current` is still the outgoing picture here
      if (time >= motion.bound - slack || current.el.ended) current.wantPlay = false
      const mix = dissolve ? dissolve.mix : 0
      const rest = restOf(motion.target)
      // the card stays through the dissolve; with a newer request waiting behind it, only if that is Back again
      const waiting = queued ? restOf(queued.target) : null
      const backAgain = !!waiting && waiting.start < (rest?.start ?? 0) && waiting.ui.visible
      const uiVisible = queued ? backAgain : !!rest && rest.ui.visible
      commit({ progress: Math.min(1, Math.max(0, mix)), uiVisible, time })
    } else {
      const rest = restOf(activeState)
      if (rest) {
        const timing = loopTiming(rest)
        if (rest.idle.mode === 'hold' || !timing.loops) {
          const stopAt = rest.idle.mode === 'hold' ? rest.idle.at : rest.start
          const early = rest.idle.mode === 'hold' ? frameAhead : 0
          if (current.wantPlay && (time >= stopAt - slack - early || current.el.ended)) current.wantPlay = false
          // Ran well past the held frame (a stalled phone): settle back onto it the way Back does, fading
          // off the still of that frame while the film is put there out of sight. Once per arrival.
          if (holdCheck === activeState && current.el.paused && !current.el.seeking && !dissolve && !queued) {
            const id = holdCheck
            holdCheck = null
            if (rest.idle.mode === 'hold' && time > rest.idle.at + HOLD_OVERRUN_FRAMES / (manifest.fps > 0 ? manifest.fps : 24)) {
              reseating = true
              beginJump(id)
            }
          }
        } else {
          if (!dissolve && time >= timing.fadeAt - slack) {
            const incoming: 0 | 1 = active === 0 ? 1 : 0
            if (other.seekTarget === null || Math.abs(other.seekTarget - rest.start) > 0.001) seekLayer(other, rest.start)
            setRate(other, rateFor(rest, pace), false)
            dissolve = { purpose: 'loop', incoming, mix: 0, duration: Math.max(0.05, timing.crossfade), speed: 1, play: true, started: false }
            waitingSince = now()
          }
          // never run on into the next state's footage while resting
          if (dissolve && dissolve.incoming !== active && (time >= rest.end - slack || current.el.ended)) current.wantPlay = false
        }
      }
      commit({ time })
    }

    // watchdog: something that should be moving is not
    const mover = layers[active]
    if (mover.wantPlay && !mover.el.paused) {
      const at = mover.el.currentTime
      if (at !== lastAdvanceTime) {
        lastAdvanceTime = at
        lastAdvanceAt = now()
      } else if (now() - lastAdvanceAt > PLAY_STALL_MS) {
        fail()
        return
      }
    } else {
      lastAdvanceAt = now()
    }

    syncPlay(layers[0])
    syncPlay(layers[1])
    paint()
    if (dirty && now() - lastEmit >= EMIT_INTERVAL_MS) publish()
  }

  function loop(stamp: number): void {
    raf = requestAnimationFrame(loop)
    step(stamp)
  }

  /* ---------- posters as the journey ---------- */

  function posterGoTo(target: RestStateId, instant: boolean, resolve: (() => void) | null): void {
    if (resolve) pendingResolve = resolve
    takeoverBusy = false
    const fromRest = draft.target
    const from = manifest.states[fromRest]
    if (posterTravel && posterTravel.target === target) return // already on the way: the new promise rides along
    const route = planRoute(manifest, {
      from: fromRest,
      atRest: true,
      target,
      time: from ? restPoint(from) : 0,
      instant,
    })
    stopPosterTravel()
    showPoster(posterFor(target))
    const duration = posterTravelSeconds(manifest, route)
    if (duration <= 0) {
      settleSnapshot(target)
      resolvePending()
      tryTakeover()
      return
    }
    activeAtRest = false
    const first = posterStatus(manifest, route, target, 0, duration)
    commit({
      target,
      state: first.state,
      phase: 'transition',
      progress: 0,
      uiVisible: false,
      time: manifest.states[first.state]?.start ?? 0,
    })
    const travel: PosterTravel = {
      route,
      target,
      startedAt: now(),
      duration,
      timer: setInterval(() => posterStep(travel), 50),
    }
    posterTravel = travel
  }

  function posterStep(travel: PosterTravel): void {
    if (posterTravel !== travel) return
    const elapsed = (now() - travel.startedAt) / 1000
    const status = posterStatus(manifest, travel.route, travel.target, elapsed, travel.duration)
    if (status.done) {
      stopPosterTravel()
      settleSnapshot(travel.target)
      resolvePending()
      tryTakeover()
      return
    }
    commit({ state: status.state, progress: status.progress, uiVisible: status.uiVisible })
  }

  function stopPosterTravel(): void {
    if (!posterTravel) return
    clearInterval(posterTravel.timer)
    posterTravel = null
  }

  /* ---------- events ---------- */

  function onVisibility(): void {
    hidden = document.hidden
    if (hidden) {
      if (layers) for (const layer of layers) if (!layer.el.paused) layer.el.pause()
    } else {
      const t = now()
      lastStep = t
      lastAdvanceAt = t
      lastLoadChange = t
      waitingSince = t
      // a play() cut off by leaving the page has to be asked again
      if (layers && draft.media === 'pending' && !draft.proven && layers[active].hasSrc) prove(layers[active])
    }
  }

  function attach(next: StageLayers): () => void {
    if (destroyed) return () => {}
    if (els) detach()
    els = next
    const reuse = (el: HTMLVideoElement): Layer => {
      const layer = makeLayer(el)
      dressVideo(el)
      layer.hasSrc = chosenSrc !== null && el.getAttribute('src') === chosenSrc
      return layer
    }
    layers = [reuse(next.a), reuse(next.b)]
    active = 0
    dissolve = null
    queued = null
    motion = { kind: 'rest' }
    filmLoaded = false
    sawCanPlayThrough = false
    takeoverBusy = false
    next.film.style.opacity = '0'
    posterUrl = null
    posterFront = 0
    showPoster(posterFor(draft.target), false)
    paint()

    disposers = []
    const listen = (target: EventTarget, type: string, handler: () => void): void => {
      target.addEventListener(type, handler)
      disposers.push(() => target.removeEventListener(type, handler))
    }
    for (const layer of layers) {
      const el = layer.el
      listen(el, 'error', () => {
        if (layer.hasSrc) fail()
      })
      listen(el, 'emptied', () => {
        if (draft.media === 'ready') fail()
      })
      listen(el, 'playing', () => onPlaying(layer))
      listen(el, 'loadedmetadata', () => {
        if (draft.media === 'pending' && layers && layer === layers[active]) showFirstFrame(layer)
      })
      listen(el, 'canplaythrough', () => {
        if (layers && layer === layers[active]) sawCanPlayThrough = true
        checkLoad()
      })
      for (const type of ['progress', 'loadeddata', 'canplay', 'loadedmetadata']) listen(el, type, checkLoad)
      if (hasVfc) {
        const onFrame = (): void => {
          layer.frames++
          if (!layers || (layers[0] !== layer && layers[1] !== layer)) return
          layer.vfc = el.requestVideoFrameCallback(onFrame)
          step(now())
        }
        layer.vfc = el.requestVideoFrameCallback(onFrame)
        disposers.push(() => el.cancelVideoFrameCallback(layer.vfc))
      }
    }
    listen(document, 'visibilitychange', onVisibility)
    hidden = document.hidden
    lastStep = now()
    raf = requestAnimationFrame(loop)
    disposers.push(() => cancelAnimationFrame(raf))

    if (draft.media === 'pending') loadFilm()

    const mine = layers
    return (): void => {
      if (layers === mine) detach()
    }
  }

  /** Let go of the elements. The engine carries on with timers, as if the film were still loading. */
  function detach(): void {
    if (!els) return
    const wasReady = draft.media === 'ready'
    if (wasReady) commit({ media: 'pending' })
    toPosters(wasReady)
    for (const dispose of disposers) dispose()
    disposers = []
    cancelAnimationFrame(raf)
    els = null
    layers = null
    filmLoaded = false
    posterUrl = null
  }

  /* ---------- public ---------- */

  const engine: StageEngine = {
    getSnapshot: () => snap,

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    goTo(target: RestStateId, goOptions?: GoToOptions): Promise<void> {
      if (destroyed || !restOf(target)) return Promise.resolve()
      resolvePending() // the older journey is superseded
      const instant = goOptions?.instant === true
      return new Promise<void>((resolve) => {
        if (draft.media === 'ready' && layers) {
          pendingResolve = resolve
          if (motion.kind === 'scrub') {
            motion = { kind: 'rest' }
            activeAtRest = true
            activeState = draft.target
          }
          startMotion(target, instant)
          publish()
        } else {
          posterGoTo(target, instant, resolve)
          publish()
        }
      })
    },

    skip() {
      if (destroyed || draft.phase !== 'transition') return
      if (draft.media === 'ready' && layers) {
        if (motion.kind === 'travel') {
          startMotion(draft.target, true)
          publish()
        }
        return
      }
      if (posterTravel) {
        const target = posterTravel.target
        stopPosterTravel()
        settleSnapshot(target)
        resolvePending()
        tryTakeover()
        publish()
      }
    },

    setPace(next: Pace) {
      pace = next // read on the next frame; the rate eases over
    },

    start() {
      if (destroyed) return
      gestured = true
      reduced = false
      disarmGesture()
      unblock()
    },

    setReducedMotion(next: boolean) {
      if (destroyed || reduced === next) return
      reduced = next
      const media: MediaStatus = draft.media
      if (wantsStatic()) {
        if (media === 'pending' || media === 'ready' || media === 'blocked') {
          commit({ media: 'static', loadProgress: 1 })
          toPosters(media === 'ready')
        }
      } else if (media === 'static') {
        commit({ media: 'pending', loadProgress: filmLoaded ? 1 : 0 })
        if (els) loadFilm()
      }
      publish()
    },

    setManifest(next: MediaManifest) {
      if (destroyed || next === manifest) return
      manifest = next
      if (draft.media !== 'ready' || !layers) {
        showPoster(posterFor(draft.target))
        const state = manifest.states[draft.state]
        commit({ time: state ? state.start : 0, uiVisible: draft.phase === 'rest' ? !!state?.ui.visible : draft.uiVisible })
        publish()
        return
      }
      showPoster(posterFor(draft.target), false)
      if (motion.kind !== 'rest' || dissolve) return // journeys read the new numbers on their next frame
      const rest = restOf(activeState)
      if (!rest) return
      const layer = layers[active]
      const time = layer.el.currentTime
      const slack = frameSlack(manifest)
      const hold = rest.idle.mode === 'hold'
      const off = hold ? Math.abs(time - restPoint(rest)) > slack : time < rest.start - slack || time > rest.end + slack
      if (off) {
        // The range moved out from under the playhead (playground edit): go to it directly.
        layer.wantPlay = false
        try {
          layer.el.currentTime = restPoint(rest)
        } catch {
          /* ignore */
        }
      }
      enterRest(activeState as RestStateId)
      publish()
    },

    scrub(time: number) {
      if (destroyed) return
      resolvePending()
      queued = null
      const clamped = Math.min(Math.max(0, time), Math.max(0, manifest.duration - 0.01))
      if (draft.media === 'ready' && layers) {
        if (dissolve) {
          layers[dissolve.incoming].wantPlay = false
          dissolve = null
        }
        const layer = layers[active]
        for (const each of layers) {
          each.wantPlay = false
          if (!each.el.paused) each.el.pause()
        }
        if (motion.kind === 'scrub') {
          motion.pending = clamped
        } else {
          motion = { kind: 'scrub', pending: clamped }
        }
        if (!layer.el.seeking) {
          motion.pending = null
          try {
            layer.el.currentTime = clamped
          } catch {
            /* ignore */
          }
        }
        paint()
      } else {
        stopPosterTravel()
      }
      // back to the rest state it was in or heading for; the playhead is wherever it was put
      activeState = draft.target
      activeAtRest = true
      const rest = restOf(draft.target)
      commit({ state: draft.target, phase: 'rest', progress: 1, uiVisible: !!rest?.ui.visible, time: clamped }, true)
      publish()
    },

    attach,

    destroy() {
      if (destroyed) return
      detach()
      disarmGesture()
      destroyed = true
      stopPosterTravel()
      cancelAnimationFrame(raf)
      resolvePending()
      listeners.clear()
    },
  }

  return engine
}
