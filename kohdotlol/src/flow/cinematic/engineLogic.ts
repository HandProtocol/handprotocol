/**
 * The pure half of the cinematic engine: no DOM, no timers, no media URLs.
 * Everything here takes the manifest as a parameter so it can be tested under
 * plain Node (see engineLogic.test.ts).
 */

import type {
  CinematicState,
  CinematicStateId,
  MediaManifest,
  MediaSource,
  RestState,
  RestStateId,
  TransitionState,
} from '../config/timeline'
import type { Pace } from './types'

/** How the engine should get from where the picture is to a rest state. */
export type Route =
  /** Already resting there. Nothing to do. */
  | { kind: 'none' }
  /** Another name for the same stretch of film (DETAILS_IDLE <-> CONFIRMING): rename, touch nothing. */
  | { kind: 'relabel' }
  /** The picture is still inside the target's loop range (it had only just left): settle back, no seek. */
  | { kind: 'stay' }
  /** Keep playing forwards through these states; the last one is the target. No seek. */
  | { kind: 'forward'; path: CinematicStateId[] }
  /** Not ahead in the film (or instant): seek the spare layer and dissolve. */
  | { kind: 'jump' }

export interface RouteInput {
  /** The state the active picture is in (a rest state, or the transition being played). */
  from: CinematicStateId
  /** True when the picture is at rest in `from` (not travelling, not mid-jump). */
  atRest: boolean
  target: RestStateId
  /** Film time of the active picture, seconds. */
  time: number
  instant?: boolean
}

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value)

/** Half a frame: the slack used when comparing film times. */
export function frameSlack(manifest: MediaManifest): number {
  return 0.5 / (manifest.fps > 0 ? manifest.fps : 24)
}

export function sameRange(a: CinematicState, b: CinematicState): boolean {
  return Math.abs(a.start - b.start) < 1e-6 && Math.abs(a.end - b.end) < 1e-6
}

/** Shortest way from one state to another following `next`. Excludes `from`, includes `to`. */
export function findPath(
  manifest: MediaManifest,
  from: CinematicStateId,
  to: CinematicStateId,
): CinematicStateId[] | null {
  if (from === to) return []
  const cameFrom = new Map<CinematicStateId, CinematicStateId>()
  const seen = new Set<CinematicStateId>([from])
  const queue: CinematicStateId[] = [from]
  while (queue.length > 0) {
    const at = queue.shift() as CinematicStateId
    const state = manifest.states[at]
    if (!state) continue
    for (const step of state.next) {
      if (seen.has(step) || !manifest.states[step]) continue
      seen.add(step)
      cameFrom.set(step, at)
      if (step === to) {
        const path: CinematicStateId[] = [to]
        let back = at
        while (back !== from) {
          path.unshift(back)
          back = cameFrom.get(back) as CinematicStateId
        }
        return path
      }
      queue.push(step)
    }
  }
  return null
}

/** Where a jump lands in a rest state: the held frame, or the head of the loop. */
export function restPoint(state: CinematicState): number {
  if (state.kind === 'rest' && state.idle.mode === 'hold') return state.idle.at
  return state.start
}

export function planRoute(manifest: MediaManifest, input: RouteInput): Route {
  const { from, target, time, atRest } = input
  const fromState = manifest.states[from]
  const targetState = manifest.states[target]
  const slack = frameSlack(manifest)
  if (!targetState) return { kind: 'none' }
  if (!fromState) return { kind: 'jump' }

  if (from === target && atRest) {
    const inside = time >= targetState.start - slack && time <= targetState.end + slack
    return inside ? { kind: 'none' } : { kind: 'jump' }
  }

  // Two names for one stretch of film: never a seek, never a dissolve, even when asked for "instant".
  if (atRest && fromState.kind === 'rest' && sameRange(fromState, targetState)) {
    const linked = fromState.next.includes(target) || targetState.next.includes(from)
    if (linked && time >= targetState.start - slack && time <= targetState.end + slack) return { kind: 'relabel' }
  }

  if (input.instant) return { kind: 'jump' }

  const path = findPath(manifest, from, target)
  if (path && path.length > 0) {
    // Forwards only works if nothing on the way lies behind the playhead.
    let cursor = time
    // (At rest the playhead must not have been dragged back before `from`; in transit it may still be in the lead-in.)
    let ahead = !atRest || time >= fromState.start - slack
    for (const id of path) {
      const step = manifest.states[id]
      if (step.end < cursor - slack) {
        ahead = false
        break
      }
      cursor = Math.max(cursor, step.start)
    }
    if (ahead && path.some((id) => manifest.states[id].kind === 'transition')) return { kind: 'forward', path }
  }

  // Turned back before the picture had left the target's loop: no need to cut.
  if (
    !atRest &&
    targetState.kind === 'rest' &&
    targetState.idle.mode === 'loop' &&
    time >= targetState.start - slack &&
    time < targetState.end - slack
  ) {
    return { kind: 'stay' }
  }

  return { kind: 'jump' }
}

export interface TravelStatus {
  /** The transition the picture is in (or about to enter, or has just left on the way to the next). */
  state: CinematicStateId
  /** 0..1 through that transition. */
  progress: number
  /** The interface for the target may appear: past the last transition's reveal point. */
  uiVisible: boolean
  /** The playhead has reached the target's range. */
  arrived: boolean
}

/** Read off where a forward journey is from nothing but the film time. */
export function travelStatus(manifest: MediaManifest, path: CinematicStateId[], time: number): TravelStatus {
  const slack = frameSlack(manifest)
  const targetId = path[path.length - 1]
  const target = manifest.states[targetId]
  const transitions = path.map((id) => manifest.states[id]).filter((s): s is TransitionState => s?.kind === 'transition')
  if (!target) return { state: targetId, progress: 1, uiVisible: false, arrived: true }
  const arrived = time >= target.start - slack
  if (transitions.length === 0) {
    return { state: targetId, progress: arrived ? 1 : 0, uiVisible: arrived && target.ui.visible, arrived }
  }
  let current = transitions[0]
  for (const transition of transitions) {
    if (transition.start <= time + slack) current = transition
  }
  const length = current.end - current.start
  const progress = length > 0 ? clamp01((time - current.start) / length) : time >= current.end ? 1 : 0
  const last = transitions[transitions.length - 1]
  const uiVisible = target.ui.visible && current === last && progress >= last.uiRevealAt
  return { state: current.id, progress, uiVisible, arrived }
}

/** Playback speed of a state at rest or in transit. */
export function rateFor(state: CinematicState, pace: Pace): number {
  const rate = state.kind === 'transition' && pace === 'fast' ? state.fastRate : state.rate
  return sanitiseRate(rate)
}

/** Browsers refuse rates far outside this band; keep the film moving rather than throw. */
export function sanitiseRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1
  return Math.min(8, Math.max(0.1, rate))
}

/**
 * Speed while travelling: that of the transition being played, or of the next
 * one when the playhead is still in a rest range on the way (the tail of the
 * loop it left, or a rest state passed straight through).
 */
export function travelRate(manifest: MediaManifest, path: CinematicStateId[], time: number, pace: Pace): number {
  const slack = frameSlack(manifest)
  let last: TransitionState | null = null
  for (const id of path) {
    const state = manifest.states[id]
    if (state?.kind !== 'transition') continue
    last = state
    if (state.end > time + slack) return rateFor(state, pace)
  }
  return last ? rateFor(last, pace) : 1
}

/**
 * One journey's speed curve. Instead of running a transition at one speed and
 * stopping dead on the rest frame, the film gathers speed, runs faster than
 * the set rate through the middle, and slows into the frame. The curve is
 * scaled so the journey takes as long as it did at the set rates.
 */
export interface TravelCurve {
  /** Film time the journey set out from. */
  from: number
  /** Film time it comes to rest at. */
  to: number
  /** Average speed the set rates add up to over this stretch. */
  base: number
  /** False when the film was already moving: no slow start, only the slow landing. */
  easeIn: boolean
}

/** Share of the journey (by film distance) spent gathering speed. */
const EASE_IN_SHARE = 0.16
/** Share spent slowing into the frame: longer than the start, so the landing is felt. */
const EASE_OUT_SHARE = 0.42
/** Slowest speed at either end, as a share of the peak. */
const EDGE_SPEED = 0.18

const smooth = (x: number) => {
  const t = clamp01(x)
  return t * t * (3 - 2 * t)
}

/** 0..1 speed shape over the journey's distance. */
function speedShape(p: number, easeIn: boolean): number {
  const rise = easeIn ? smooth(p / EASE_IN_SHARE) : 1
  const fall = smooth((1 - p) / EASE_OUT_SHARE)
  return EDGE_SPEED + (1 - EDGE_SPEED) * rise * fall
}

/** Peak speed as a multiple of the average, so time over the journey is unchanged. */
function peakFactor(easeIn: boolean): number {
  const steps = 400
  let sum = 0
  for (let i = 0; i < steps; i++) sum += 1 / speedShape((i + 0.5) / steps, easeIn)
  return sum / steps
}

const PEAK = { easeIn: peakFactor(true), glide: peakFactor(false) }

export function travelCurve(
  manifest: MediaManifest,
  path: CinematicStateId[],
  time: number,
  pace: Pace,
  easeIn: boolean,
): TravelCurve {
  const target = manifest.states[path[path.length - 1]]
  const to = target ? target.start : time
  // Film between transitions (a rest passed straight through) plays at the speed of what comes next, as travelRate does.
  let cursor = time
  let seconds = 0
  let last: TransitionState | null = null
  for (const id of path) {
    const state = manifest.states[id]
    if (state?.kind !== 'transition') continue
    last = state
    const rate = rateFor(state, pace)
    const end = Math.min(to, state.end)
    if (end > cursor) {
      seconds += (end - cursor) / rate
      cursor = end
    }
  }
  if (last && to > cursor) seconds += (to - cursor) / rateFor(last, pace)
  const base = seconds > 0 && to > time ? (to - time) / seconds : travelRate(manifest, path, time, pace)
  return { from: time, to, base, easeIn }
}

/** Playback speed at `time` on a journey's curve. */
export function easedRate(curve: TravelCurve, time: number): number {
  const length = curve.to - curve.from
  if (!(length > 0)) return sanitiseRate(curve.base)
  const p = clamp01((time - curve.from) / length)
  const peak = curve.easeIn ? PEAK.easeIn : PEAK.glide
  return sanitiseRate(curve.base * peak * speedShape(p, curve.easeIn))
}

export interface LoopTiming {
  /** False when the range is too short to loop: hold its first frame instead. */
  loops: boolean
  /** Wall seconds of dissolve actually used (never more than half a pass). */
  crossfade: number
  /** Film time at which the spare layer starts from `start` and the dissolve begins. */
  fadeAt: number
  /** Wall seconds from one dissolve start to the next. */
  period: number
}

/** A pass shorter than this (wall seconds) is not worth looping. */
const MIN_LOOP_PASS = 0.3

export function loopTiming(state: RestState): LoopTiming {
  const rate = sanitiseRate(state.rate)
  const length = Math.max(0, state.end - state.start)
  const pass = length / rate
  if (state.idle.mode !== 'loop' || pass < MIN_LOOP_PASS) {
    return { loops: false, crossfade: 0, fadeAt: state.end, period: 0 }
  }
  const crossfade = Math.max(0, Math.min(state.idle.crossfade, pass / 2))
  return { loops: true, crossfade, fadeAt: state.end - crossfade * rate, period: pass - crossfade }
}

/** Ease for dissolves: slow in, slow out. */
export function ease(mix: number): number {
  const x = clamp01(mix)
  return x * x * (3 - 2 * x)
}

/** Sources are listed smallest-screen first: take the first one big enough. */
export function pickSource(
  sources: MediaSource[],
  shortSide: number,
  canPlay: (type: string) => boolean = () => true,
): MediaSource | null {
  const playable = sources.filter((source) => !source.type || canPlay(source.type))
  const pool = playable.length > 0 ? playable : sources
  if (pool.length === 0) return null
  for (const source of pool) {
    if (source.maxShortSide !== undefined && shortSide <= source.maxShortSide) return source
  }
  return pool.find((source) => source.maxShortSide === undefined) ?? pool[pool.length - 1]
}

/** Film seconds that must be buffered before the awakening can begin: to the end of the first rest after `from`. */
export function loadNeed(manifest: MediaManifest, from: RestStateId = 'LOADING'): number {
  let at: CinematicState | undefined = manifest.states[from]
  const seen = new Set<CinematicStateId>()
  while (at && !seen.has(at.id)) {
    seen.add(at.id)
    const next: CinematicState | undefined = manifest.states[at.next[0]]
    if (!next) break
    at = next
    if (at.kind === 'rest') break
  }
  const need = at ? at.end : manifest.duration
  return Math.max(0.1, Math.min(need, manifest.duration || need))
}

/** 0..1 of the needed opening that is buffered. */
export function loadFraction(bufferedEnd: number, need: number): number {
  if (need <= 0) return 1
  return clamp01(bufferedEnd / need)
}

/**
 * How long posters take to stand in for a journey, wall seconds: in the
 * neighbourhood of a fast transition, never long enough to feel like waiting.
 */
export function posterTravelSeconds(manifest: MediaManifest, route: Route): number {
  if (route.kind === 'none' || route.kind === 'relabel' || route.kind === 'stay') return 0
  if (route.kind === 'jump') return Math.max(0.2, manifest.jumpCrossfade)
  let total = 0
  for (const id of route.path) {
    const state = manifest.states[id]
    if (state?.kind === 'transition') total += (state.end - state.start) / sanitiseRate(state.fastRate)
  }
  return Math.min(1.4, Math.max(0.7, total))
}

export interface PosterStatus {
  state: CinematicStateId
  progress: number
  uiVisible: boolean
  done: boolean
}

/** The same reading as travelStatus, for a journey made of posters and a clock. */
export function posterStatus(
  manifest: MediaManifest,
  route: Route,
  target: RestStateId,
  elapsed: number,
  duration: number,
): PosterStatus {
  const targetState = manifest.states[target]
  const visible = targetState ? targetState.ui.visible : false
  const progress = duration > 0 ? clamp01(elapsed / duration) : 1
  const done = progress >= 1
  if (route.kind === 'forward') {
    const transitions = route.path.filter((id) => manifest.states[id]?.kind === 'transition')
    const lastId = transitions[transitions.length - 1]
    const last = lastId ? (manifest.states[lastId] as TransitionState) : null
    if (last) return { state: last.id, progress, uiVisible: visible && progress >= last.uiRevealAt, done }
  }
  return { state: target, progress, uiVisible: visible && progress >= 0.5, done }
}

/** Is this film time inside the state's range? */
export function inRange(state: CinematicState, time: number, slack = 0): boolean {
  return time >= state.start - slack && time <= state.end + slack
}

/** object-position for a focal point. */
export function objectPosition(focal: { x: number; y: number }): string {
  const pct = (v: number) => `${Math.round(clamp01(v) * 1000) / 10}%`
  return `${pct(focal.x)} ${pct(focal.y)}`
}
