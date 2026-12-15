import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CinematicState, CinematicStateId, MediaManifest, RestState } from '../config/timeline.ts'
import {
  ease,
  easedRate,
  findPath,
  loadFraction,
  loadNeed,
  loopTiming,
  objectPosition,
  pickSource,
  planRoute,
  posterStatus,
  posterTravelSeconds,
  rateFor,
  restPoint,
  travelCurve,
  travelRate,
  travelStatus,
} from './engineLogic.ts'

const base = {
  focal: { x: 0.5, y: 0.5 },
  mobileFocal: { x: 0.5, y: 0.5 },
  effects: { mist: 0, light: 0, scrim: 0, ripples: false },
}

function rest(
  id: RestState['id'],
  start: number,
  end: number,
  next: CinematicStateId[],
  idle: RestState['idle'],
  rate = 0.5,
  visible = true,
): CinematicState {
  return { ...base, id, kind: 'rest', label: id, start, end, rate, idle, ui: { position: 'left', visible }, poster: `${id}.webp`, next }
}

function move(
  id: Exclude<CinematicStateId, RestState['id']>,
  start: number,
  end: number,
  settlesTo: RestState['id'],
  uiRevealAt: number,
  rate = 1,
  fastRate = 2,
): CinematicState {
  return {
    ...base,
    id,
    kind: 'transition',
    label: id,
    start,
    end,
    rate,
    fastRate,
    settlesTo,
    uiRevealAt,
    ui: { position: 'left', visible: false },
    poster: `${settlesTo}.webp`,
    next: [settlesTo],
  }
}

const manifest: MediaManifest = {
  version: 1,
  sources: [
    { src: 'small.mp4', type: 'video/mp4', maxShortSide: 540 },
    { src: 'big.mp4', type: 'video/mp4' },
  ],
  duration: 32,
  fps: 24,
  aspect: 16 / 9,
  jumpCrossfade: 0.7,
  states: {
    LOADING: rest('LOADING', 0, 1, ['AWAKENING'], { mode: 'hold', at: 0.2 }, 1, false),
    AWAKENING: move('AWAKENING', 0.2, 6, 'SERVICE_IDLE', 0.6, 1, 2.5),
    SERVICE_IDLE: rest('SERVICE_IDLE', 6, 8, ['SERVICE_TO_DATE'], { mode: 'loop', crossfade: 0.9 }),
    SERVICE_TO_DATE: move('SERVICE_TO_DATE', 8, 15, 'DATE_IDLE', 0.7, 1.7, 3.4),
    DATE_IDLE: rest('DATE_IDLE', 15, 17, ['DATE_TO_TIME'], { mode: 'loop', crossfade: 0.8 }),
    DATE_TO_TIME: move('DATE_TO_TIME', 17, 20, 'TIME_IDLE', 0.5),
    TIME_IDLE: rest('TIME_IDLE', 20, 21, ['TIME_TO_DETAILS'], { mode: 'loop', crossfade: 0.7 }),
    TIME_TO_DETAILS: move('TIME_TO_DETAILS', 21, 23, 'DETAILS_IDLE', 0.5),
    DETAILS_IDLE: rest('DETAILS_IDLE', 23, 24, ['CONFIRMING', 'FINAL_REVEAL'], { mode: 'loop', crossfade: 0.6 }, 0.4),
    CONFIRMING: rest('CONFIRMING', 23, 24, ['DETAILS_IDLE', 'FINAL_REVEAL'], { mode: 'loop', crossfade: 0.6 }, 0.4),
    FINAL_REVEAL: move('FINAL_REVEAL', 24, 31.5, 'COMPLETE_IDLE', 0.8, 1, 1.6),
    COMPLETE_IDLE: rest('COMPLETE_IDLE', 31.5, 32, [], { mode: 'hold', at: 31.9 }, 1),
  },
}

test('findPath follows next, shortest first', () => {
  assert.deepEqual(findPath(manifest, 'LOADING', 'SERVICE_IDLE'), ['AWAKENING', 'SERVICE_IDLE'])
  assert.deepEqual(findPath(manifest, 'LOADING', 'DATE_IDLE'), ['AWAKENING', 'SERVICE_IDLE', 'SERVICE_TO_DATE', 'DATE_IDLE'])
  assert.deepEqual(findPath(manifest, 'DETAILS_IDLE', 'COMPLETE_IDLE'), ['FINAL_REVEAL', 'COMPLETE_IDLE'])
  assert.deepEqual(findPath(manifest, 'CONFIRMING', 'COMPLETE_IDLE'), ['FINAL_REVEAL', 'COMPLETE_IDLE'])
  assert.equal(findPath(manifest, 'DATE_IDLE', 'SERVICE_IDLE'), null)
  assert.deepEqual(findPath(manifest, 'DATE_IDLE', 'DATE_IDLE'), [])
})

test('going to where you already rest is nothing', () => {
  assert.deepEqual(planRoute(manifest, { from: 'LOADING', atRest: true, target: 'LOADING', time: 0.2 }), { kind: 'none' })
  assert.deepEqual(planRoute(manifest, { from: 'LOADING', atRest: true, target: 'LOADING', time: 0 }), { kind: 'none' })
  assert.deepEqual(planRoute(manifest, { from: 'DATE_IDLE', atRest: true, target: 'DATE_IDLE', time: 16, instant: true }), {
    kind: 'none',
  })
  // scrubbed away from it: must come back
  assert.deepEqual(planRoute(manifest, { from: 'DATE_IDLE', atRest: true, target: 'DATE_IDLE', time: 3 }), { kind: 'jump' })
})

test('forward from mid-loop is one playback, also when chained', () => {
  assert.deepEqual(planRoute(manifest, { from: 'SERVICE_IDLE', atRest: true, target: 'DATE_IDLE', time: 6.9 }), {
    kind: 'forward',
    path: ['SERVICE_TO_DATE', 'DATE_IDLE'],
  })
  assert.deepEqual(planRoute(manifest, { from: 'LOADING', atRest: true, target: 'DATE_IDLE', time: 0.2 }), {
    kind: 'forward',
    path: ['AWAKENING', 'SERVICE_IDLE', 'SERVICE_TO_DATE', 'DATE_IDLE'],
  })
  // extending while still in the tail of the loop being left (playhead before the transition's start)
  assert.deepEqual(planRoute(manifest, { from: 'SERVICE_TO_DATE', atRest: false, target: 'TIME_IDLE', time: 7.2 }), {
    kind: 'forward',
    path: ['DATE_IDLE', 'DATE_TO_TIME', 'TIME_IDLE'],
  })
  // extending a journey already under way
  assert.deepEqual(planRoute(manifest, { from: 'SERVICE_TO_DATE', atRest: false, target: 'TIME_IDLE', time: 11 }), {
    kind: 'forward',
    path: ['DATE_IDLE', 'DATE_TO_TIME', 'TIME_IDLE'],
  })
})

test('back, instant, and behind-the-playhead are jumps', () => {
  assert.equal(planRoute(manifest, { from: 'DATE_IDLE', atRest: true, target: 'SERVICE_IDLE', time: 16 }).kind, 'jump')
  assert.equal(planRoute(manifest, { from: 'SERVICE_IDLE', atRest: true, target: 'DATE_IDLE', time: 7, instant: true }).kind, 'jump')
  assert.equal(planRoute(manifest, { from: 'SERVICE_TO_DATE', atRest: false, target: 'SERVICE_IDLE', time: 11 }).kind, 'jump')
  // playhead scrubbed past the target
  assert.equal(planRoute(manifest, { from: 'SERVICE_IDLE', atRest: true, target: 'DATE_IDLE', time: 25 }).kind, 'jump')
  assert.equal(planRoute(manifest, { from: 'COMPLETE_IDLE', atRest: true, target: 'LOADING', time: 31.9 }).kind, 'jump')
})

test('turning back before leaving the loop range does not cut', () => {
  assert.deepEqual(planRoute(manifest, { from: 'SERVICE_TO_DATE', atRest: false, target: 'SERVICE_IDLE', time: 7.2 }), {
    kind: 'stay',
  })
  // hold states have one frame to be on: that is a jump
  assert.equal(planRoute(manifest, { from: 'AWAKENING', atRest: false, target: 'LOADING', time: 0.5 }).kind, 'jump')
})

test('details and confirming are one stretch of film: relabel only', () => {
  assert.deepEqual(planRoute(manifest, { from: 'DETAILS_IDLE', atRest: true, target: 'CONFIRMING', time: 23.4 }), { kind: 'relabel' })
  assert.deepEqual(planRoute(manifest, { from: 'CONFIRMING', atRest: true, target: 'DETAILS_IDLE', time: 23.9 }), { kind: 'relabel' })
  assert.deepEqual(planRoute(manifest, { from: 'CONFIRMING', atRest: true, target: 'DETAILS_IDLE', time: 23.9, instant: true }), {
    kind: 'relabel',
  })
  assert.deepEqual(planRoute(manifest, { from: 'CONFIRMING', atRest: true, target: 'COMPLETE_IDLE', time: 23.9 }), {
    kind: 'forward',
    path: ['FINAL_REVEAL', 'COMPLETE_IDLE'],
  })
  assert.deepEqual(planRoute(manifest, { from: 'DETAILS_IDLE', atRest: true, target: 'COMPLETE_IDLE', time: 23.1 }), {
    kind: 'forward',
    path: ['FINAL_REVEAL', 'COMPLETE_IDLE'],
  })
})

test('travelStatus: lead-in, progress, reveal, arrival', () => {
  const path: CinematicStateId[] = ['SERVICE_TO_DATE', 'DATE_IDLE']
  // still in the tail of the loop it left
  assert.deepEqual(travelStatus(manifest, path, 7), { state: 'SERVICE_TO_DATE', progress: 0, uiVisible: false, arrived: false })
  const mid = travelStatus(manifest, path, 11.5)
  assert.equal(mid.state, 'SERVICE_TO_DATE')
  assert.equal(mid.progress, 0.5)
  assert.equal(mid.uiVisible, false)
  assert.equal(travelStatus(manifest, path, 8 + 7 * 0.69).uiVisible, false)
  assert.equal(travelStatus(manifest, path, 8 + 7 * 0.71).uiVisible, true)
  const end = travelStatus(manifest, path, 15)
  assert.equal(end.arrived, true)
  assert.equal(end.progress, 1)
})

test('travelStatus: a chain reveals only in its last transition and does not arrive at the middle rest', () => {
  const path: CinematicStateId[] = ['AWAKENING', 'SERVICE_IDLE', 'SERVICE_TO_DATE', 'DATE_IDLE']
  const first = travelStatus(manifest, path, 5.9)
  assert.equal(first.state, 'AWAKENING')
  assert.equal(first.uiVisible, false)
  assert.equal(first.arrived, false)
  const middle = travelStatus(manifest, path, 7)
  assert.equal(middle.state, 'AWAKENING')
  assert.equal(middle.progress, 1)
  assert.equal(middle.uiVisible, false)
  assert.equal(middle.arrived, false)
  const second = travelStatus(manifest, path, 14)
  assert.equal(second.state, 'SERVICE_TO_DATE')
  assert.equal(second.uiVisible, true)
})

test('travelStatus never reveals an interface the target does not have', () => {
  const back: MediaManifest = {
    ...manifest,
    states: { ...manifest.states, COMPLETE_IDLE: { ...manifest.states.COMPLETE_IDLE, ui: { position: 'center', visible: false } } },
  }
  assert.equal(travelStatus(back, ['FINAL_REVEAL', 'COMPLETE_IDLE'], 31.4).uiVisible, false)
})

test('rates', () => {
  assert.equal(rateFor(manifest.states.SERVICE_IDLE, 'fast'), 0.5)
  assert.equal(rateFor(manifest.states.SERVICE_TO_DATE, 'cinematic'), 1.7)
  assert.equal(rateFor(manifest.states.SERVICE_TO_DATE, 'fast'), 3.4)
  assert.equal(rateFor({ ...manifest.states.SERVICE_IDLE, rate: 0 }, 'cinematic'), 1)
  const path: CinematicStateId[] = ['AWAKENING', 'SERVICE_IDLE', 'SERVICE_TO_DATE', 'DATE_IDLE']
  assert.equal(travelRate(manifest, path, 3, 'cinematic'), 1)
  assert.equal(travelRate(manifest, path, 3, 'fast'), 2.5)
  // passing straight through the middle rest at the speed of what comes next
  assert.equal(travelRate(manifest, path, 7, 'cinematic'), 1.7)
  assert.equal(travelRate(manifest, path, 12, 'fast'), 3.4)
  // tail of the loop being left
  assert.equal(travelRate(manifest, ['SERVICE_TO_DATE', 'DATE_IDLE'], 6.5, 'cinematic'), 1.7)
})

test('loop timing', () => {
  const service = loopTiming(manifest.states.SERVICE_IDLE as RestState)
  // 2 s of film at 0.5 = 4 s a pass; 0.9 s dissolve covers 0.45 s of film
  assert.equal(service.loops, true)
  assert.equal(service.crossfade, 0.9)
  assert.ok(Math.abs(service.fadeAt - 7.55) < 1e-9)
  assert.ok(Math.abs(service.period - 3.1) < 1e-9)

  // range shorter than two dissolves: the dissolve shrinks to half a pass
  const short = loopTiming(rest('TIME_IDLE', 20, 20.5, [], { mode: 'loop', crossfade: 0.9 }, 1) as RestState)
  assert.equal(short.loops, true)
  assert.equal(short.crossfade, 0.25)
  assert.equal(short.fadeAt, 20.25)

  // nothing to loop
  assert.equal(loopTiming(rest('TIME_IDLE', 20, 20.1, [], { mode: 'loop', crossfade: 0.9 }, 1) as RestState).loops, false)
  assert.equal(loopTiming(manifest.states.LOADING as RestState).loops, false)
})

test('rest point, ease, object position', () => {
  assert.equal(restPoint(manifest.states.LOADING), 0.2)
  assert.equal(restPoint(manifest.states.DATE_IDLE), 15)
  assert.equal(ease(0), 0)
  assert.equal(ease(0.5), 0.5)
  assert.equal(ease(2), 1)
  assert.equal(objectPosition({ x: 0.52, y: 0.5 }), '52% 50%')
})

test('source choice by short side', () => {
  assert.equal(pickSource(manifest.sources, 390)?.src, 'small.mp4')
  assert.equal(pickSource(manifest.sources, 540)?.src, 'small.mp4')
  assert.equal(pickSource(manifest.sources, 800)?.src, 'big.mp4')
  assert.equal(pickSource(manifest.sources, 390, (type) => type !== 'video/mp4')?.src, 'small.mp4')
  assert.equal(pickSource([{ src: 'a.webm', type: 'video/webm' }, { src: 'b.mp4', type: 'video/mp4' }], 800, (t) => t === 'video/mp4')?.src, 'b.mp4')
  assert.equal(pickSource([], 800), null)
})

test('load need and fraction', () => {
  assert.equal(loadNeed(manifest), 8)
  assert.equal(loadFraction(4, 8), 0.5)
  assert.equal(loadFraction(20, 8), 1)
})

test('poster journeys', () => {
  const forward = planRoute(manifest, { from: 'SERVICE_IDLE', atRest: true, target: 'DATE_IDLE', time: 6 })
  const seconds = posterTravelSeconds(manifest, forward)
  assert.ok(seconds >= 0.7 && seconds <= 1.4)
  assert.equal(posterTravelSeconds(manifest, { kind: 'jump' }), 0.7)
  assert.equal(posterTravelSeconds(manifest, { kind: 'relabel' }), 0)
  const early = posterStatus(manifest, forward, 'DATE_IDLE', seconds * 0.5, seconds)
  assert.deepEqual(early, { state: 'SERVICE_TO_DATE', progress: 0.5, uiVisible: false, done: false })
  assert.equal(posterStatus(manifest, forward, 'DATE_IDLE', seconds * 0.75, seconds).uiVisible, true)
  assert.equal(posterStatus(manifest, forward, 'DATE_IDLE', seconds, seconds).done, true)
  const back = posterStatus(manifest, { kind: 'jump' }, 'SERVICE_IDLE', 0.1, 0.7)
  assert.equal(back.state, 'SERVICE_IDLE')
  assert.equal(back.uiVisible, false)
  assert.equal(posterStatus(manifest, { kind: 'jump' }, 'LOADING', 0.7, 0.7).uiVisible, false)
})

/** Wall seconds to play a curve from its start to its end, stepping the film by its own rate. */
function playSeconds(curve: ReturnType<typeof travelCurve>): number {
  const dt = 1 / 480
  let time = curve.from
  let wall = 0
  while (time < curve.to && wall < 120) {
    time += easedRate(curve, time) * dt
    wall += dt
  }
  return wall
}

test('a journey eases in, runs faster through the middle, and slows into the frame', () => {
  const path: CinematicStateId[] = ['SERVICE_TO_DATE', 'DATE_IDLE']
  const curve = travelCurve(manifest, path, 8, 'cinematic', true)
  const set = rateFor(manifest.states.SERVICE_TO_DATE, 'cinematic')
  assert.equal(curve.to, manifest.states.DATE_IDLE.start)
  assert.ok(Math.abs(curve.base - set) < 1e-9)
  const start = easedRate(curve, curve.from)
  const middle = easedRate(curve, (curve.from + curve.to) / 2)
  const landing = easedRate(curve, curve.to - 0.01)
  assert.ok(start < set * 0.5, `starts slow: ${start}`)
  assert.ok(middle > set * 1.3, `runs faster than the set rate: ${middle}`)
  assert.ok(landing < set * 0.5, `lands slow: ${landing}`)
  // same time overall as the set rate would take
  const plain = (curve.to - curve.from) / set
  assert.ok(Math.abs(playSeconds(curve) - plain) < 0.05 * plain)
})

test('a journey that starts on the move keeps its speed and only slows at the end', () => {
  const curve = travelCurve(manifest, ['SERVICE_TO_DATE', 'DATE_IDLE'], 10, 'cinematic', false)
  const set = rateFor(manifest.states.SERVICE_TO_DATE, 'cinematic')
  assert.ok(easedRate(curve, curve.from) > set)
  assert.ok(easedRate(curve, curve.to - 0.01) < set * 0.5)
})

test('a journey over several transitions averages their set rates by time', () => {
  const path: CinematicStateId[] = ['AWAKENING', 'SERVICE_IDLE', 'SERVICE_TO_DATE', 'DATE_IDLE']
  const curve = travelCurve(manifest, path, manifest.states.AWAKENING.start, 'fast', true)
  const a = manifest.states.AWAKENING
  const b = manifest.states.SERVICE_TO_DATE
  // the rest between them is passed through at the next transition's speed
  const seconds = (a.end - a.start) / rateFor(a, 'fast') + (b.end - a.end) / rateFor(b, 'fast')
  assert.ok(Math.abs(playSeconds(curve) - seconds) < 0.05 * seconds)
})

test('the eased rate stays inside what browsers accept', () => {
  const curve = travelCurve(manifest, ['SERVICE_TO_DATE', 'DATE_IDLE'], 8, 'fast', true)
  for (let t = curve.from; t <= curve.to; t += 0.05) {
    const rate = easedRate(curve, t)
    assert.ok(rate >= 0.1 && rate <= 8)
  }
})
