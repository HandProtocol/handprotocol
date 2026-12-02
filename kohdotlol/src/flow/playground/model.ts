/**
 * Playground model: pure helpers for the cinematic director. No React, no DOM.
 * Frame snapping, linked edge moves, the diff against the file, the exports,
 * and the message shapes the director and its preview frame exchange.
 */
import type {
  CinematicState,
  CinematicStateId,
  FocalPoint,
  MediaManifest,
  RestStateId,
  TransitionState,
  TransitionStateId,
} from '../config/timeline'
import type { CinematicSnapshot, Pace } from '../cinematic/types'
import type { MockFailMode } from '../booking/mock'

/* ---------- the film's order ---------- */

/** Every state in the order the film reaches it. */
export const STATE_ORDER: CinematicStateId[] = [
  'LOADING',
  'AWAKENING',
  'SERVICE_IDLE',
  'SERVICE_TO_DATE',
  'DATE_IDLE',
  'DATE_TO_TIME',
  'TIME_IDLE',
  'TIME_TO_DETAILS',
  'DETAILS_IDLE',
  'CONFIRMING',
  'FINAL_REVEAL',
  'COMPLETE_IDLE',
]

/** The journey a visitor walks, rest to rest. */
export const JOURNEY: RestStateId[] = ['LOADING', 'SERVICE_IDLE', 'DATE_IDLE', 'TIME_IDLE', 'DETAILS_IDLE', 'COMPLETE_IDLE']

/** The rest state a transition leaves from (the first rest state that lists it in `next`). */
export function restBefore(manifest: MediaManifest, id: TransitionStateId): RestStateId | null {
  for (const key of STATE_ORDER) {
    const state = manifest.states[key]
    if (state.kind === 'rest' && state.id !== 'CONFIRMING' && state.next.includes(id)) return state.id
  }
  return null
}

/** The state whose stretch of film holds this time. Transitions win over the rest they overlap. */
export function stateAt(manifest: MediaManifest, time: number): CinematicStateId {
  let rest: CinematicStateId | null = null
  for (const key of STATE_ORDER) {
    if (key === 'CONFIRMING') continue
    const state = manifest.states[key]
    if (time < state.start || time >= state.end) continue
    if (state.kind === 'transition') return key
    rest ??= key
  }
  if (rest) return rest
  return time >= manifest.states.COMPLETE_IDLE.start ? 'COMPLETE_IDLE' : 'LOADING'
}

/* ---------- frames ---------- */

export function fpsOf(manifest: MediaManifest): number {
  return manifest.fps > 0 ? manifest.fps : 24
}

/** The frame a browser shows at this time. */
export function frameOf(time: number, fps: number): number {
  return Math.max(0, Math.floor(time * fps + 1e-6))
}

/**
 * A time that lands on frame n and reads well in a config file: three
 * decimals, rounded up so floor(t * fps) is n and never n - 1.
 */
export function frameTime(frame: number, fps: number): number {
  return Math.ceil((Math.max(0, frame) / fps) * 1000 - 1e-6) / 1000
}

export function snapToFrame(time: number, fps: number): number {
  return frameTime(Math.round(time * fps), fps)
}

export function snapToTenth(time: number): number {
  return Math.round(time * 10) / 10
}

export function round(value: number, places = 3): number {
  const k = 10 ** places
  return Math.round(value * k) / k
}

export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value))
}

/* ---------- edits ---------- */

export function patchState(
  manifest: MediaManifest,
  id: CinematicStateId,
  change: (state: CinematicState) => CinematicState,
): MediaManifest {
  return { ...manifest, states: { ...manifest.states, [id]: change(manifest.states[id]) } }
}

export type Edge = 'start' | 'end'

const SAME = 1e-6

/**
 * Move one edge of one state. `origin` is the manifest as it was when the
 * drag began: with `linked`, every edge (and hold point) that sat on the same
 * time then moves too, so SERVICE_IDLE.end and SERVICE_TO_DATE.start stay one cut.
 * No state is left shorter than one frame.
 */
export function moveEdge(
  origin: MediaManifest,
  id: CinematicStateId,
  edge: Edge,
  to: number,
  linked: boolean,
): MediaManifest {
  const fps = fpsOf(origin)
  const min = 1 / fps
  const from = origin.states[id][edge]
  const moves: Array<{ id: CinematicStateId; edge: Edge }> = []
  const holds: CinematicStateId[] = []
  for (const key of STATE_ORDER) {
    const state = origin.states[key]
    for (const each of ['start', 'end'] as const) {
      const hit = key === id && each === edge
      if (hit || (linked && Math.abs(state[each] - from) < SAME)) moves.push({ id: key, edge: each })
    }
    if (linked && state.kind === 'rest' && state.idle.mode === 'hold' && Math.abs(state.idle.at - from) < SAME) holds.push(key)
  }
  let value = clamp(to, 0, origin.duration)
  for (const move of moves) {
    const state = origin.states[move.id]
    const both = moves.some((m) => m.id === move.id && m.edge !== move.edge)
    if (both) continue
    value = move.edge === 'start' ? Math.min(value, state.end - min) : Math.max(value, state.start + min)
  }
  value = round(value, 3)
  const states = { ...origin.states }
  for (const move of moves) states[move.id] = { ...states[move.id], [move.edge]: value } as CinematicState
  for (const key of holds) {
    const state = states[key]
    if (state.kind === 'rest' && state.idle.mode === 'hold') states[key] = { ...state, idle: { mode: 'hold', at: value } }
  }
  // A hold point must stay inside its own range.
  for (const key of STATE_ORDER) {
    const state = states[key]
    if (state === origin.states[key]) continue
    if (state.kind === 'rest' && state.idle.mode === 'hold') {
      const at = clamp(state.idle.at, state.start, state.end)
      if (at !== state.idle.at) states[key] = { ...state, idle: { mode: 'hold', at } }
    }
  }
  return { ...origin, states }
}

/* ---------- diff against the file ---------- */

type Leaf = number | string | boolean

const TOP_KEYS = ['start', 'end', 'rate', 'fastRate', 'uiRevealAt', 'idle', 'focal', 'mobileFocal', 'ui', 'effects'] as const
type TopKey = (typeof TOP_KEYS)[number]

function topValue(state: CinematicState, key: TopKey): unknown {
  return (state as unknown as Record<string, unknown>)[key]
}

function leaves(value: unknown, path: string, out: Map<string, Leaf>): void {
  if (value === undefined) return
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) leaves(v, path ? `${path}.${k}` : k, out)
    return
  }
  out.set(path, value as Leaf)
}

function same(a: Leaf | undefined, b: Leaf | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9
  return a === b
}

export interface DiffEntry {
  /** 'SERVICE_IDLE.idle.crossfade' or 'jumpCrossfade'. */
  path: string
  state: CinematicStateId | null
  before: Leaf | undefined
  after: Leaf | undefined
}

export function diffManifest(base: MediaManifest, next: MediaManifest): DiffEntry[] {
  const out: DiffEntry[] = []
  if (!same(base.jumpCrossfade, next.jumpCrossfade)) {
    out.push({ path: 'jumpCrossfade', state: null, before: base.jumpCrossfade, after: next.jumpCrossfade })
  }
  for (const id of STATE_ORDER) {
    const a = new Map<string, Leaf>()
    const b = new Map<string, Leaf>()
    for (const key of TOP_KEYS) {
      leaves(topValue(base.states[id], key), key, a)
      leaves(topValue(next.states[id], key), key, b)
    }
    for (const path of new Set([...a.keys(), ...b.keys()])) {
      if (!same(a.get(path), b.get(path))) out.push({ path: `${id}.${path}`, state: id, before: a.get(path), after: b.get(path) })
    }
  }
  return out
}

export function showLeaf(value: Leaf | undefined): string {
  if (value === undefined) return '(none)'
  if (typeof value === 'number') return String(round(value, 4))
  return String(value)
}

/* ---------- export ---------- */

function literal(value: unknown): string {
  if (typeof value === 'number') return String(round(value, 4))
  if (typeof value === 'string') return `'${value}'`
  if (typeof value === 'boolean') return String(value)
  if (value !== null && typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${literal(v)}`)
    return `{ ${parts.join(', ')} }`
  }
  return 'undefined'
}

function changedTopKeys(base: CinematicState, next: CinematicState): TopKey[] {
  return TOP_KEYS.filter((key) => {
    const a = new Map<string, Leaf>()
    const b = new Map<string, Leaf>()
    leaves(topValue(base, key), key, a)
    leaves(topValue(next, key), key, b)
    if (a.size !== b.size) return true
    for (const [path, value] of b) if (!same(a.get(path), value)) return true
    return false
  })
}

/**
 * A TypeScript fragment of what changed: for each changed state, the fields to
 * replace inside that state's entry in defaultManifest.states (timeline.ts).
 */
export function exportFragment(base: MediaManifest, next: MediaManifest): string {
  const lines: string[] = [
    '// koh.lol timeline: changed fields only.',
    '// Replace these fields inside each state of defaultManifest.states',
    '// in src/flow/config/timeline.ts. Everything not listed stays as it is.',
  ]
  let any = false
  if (!same(base.jumpCrossfade, next.jumpCrossfade)) {
    any = true
    lines.push('', '// top level of defaultManifest', `jumpCrossfade: ${literal(next.jumpCrossfade)},`)
  }
  for (const id of STATE_ORDER) {
    const keys = changedTopKeys(base.states[id], next.states[id])
    if (keys.length === 0) continue
    any = true
    lines.push('', `${id}: {`)
    for (const key of keys) {
      const before = literal(topValue(base.states[id], key))
      lines.push(`  ${key}: ${literal(topValue(next.states[id], key))}, // was ${before}`)
    }
    lines.push('},')
  }
  if (!any) lines.push('', '// Nothing differs from the file.')
  return lines.join('\n') + '\n'
}

/** The whole manifest's numbers and positions, with no media URLs (they come from the build). */
export function portableManifest(manifest: MediaManifest): unknown {
  const states: Record<string, unknown> = {}
  for (const id of STATE_ORDER) {
    const copy: Record<string, unknown> = { ...manifest.states[id] }
    delete copy.poster
    states[id] = copy
  }
  return {
    version: manifest.version,
    duration: manifest.duration,
    fps: manifest.fps,
    aspect: manifest.aspect,
    jumpCrossfade: manifest.jumpCrossfade,
    states,
  }
}

export function exportJson(manifest: MediaManifest): string {
  return JSON.stringify(portableManifest(manifest), null, 2) + '\n'
}

function isNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function readFocal(raw: unknown, fallback: FocalPoint): FocalPoint {
  const r = raw as Partial<FocalPoint> | undefined
  return r && isNum(r.x) && isNum(r.y) ? { x: clamp(r.x, 0, 1), y: clamp(r.y, 0, 1) } : fallback
}

/**
 * Read a pasted export back in over `base`. Only numbers, positions and
 * toggles are taken; ids, graph, labels, posters and sources stay the file's.
 * Throws with a plain message when the text is not a manifest.
 */
export function importJson(text: string, base: MediaManifest): MediaManifest {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('That is not JSON.')
  }
  const obj = raw as { version?: unknown; jumpCrossfade?: unknown; states?: Record<string, unknown> }
  if (!obj || typeof obj !== 'object' || !obj.states || typeof obj.states !== 'object') {
    throw new Error('No "states" in that JSON.')
  }
  if (obj.version !== undefined && obj.version !== base.version) {
    throw new Error(`Manifest version ${String(obj.version)} does not match ${base.version}.`)
  }
  const states = { ...base.states }
  for (const id of STATE_ORDER) {
    const from = obj.states[id] as Record<string, unknown> | undefined
    if (!from || typeof from !== 'object') continue
    const state = base.states[id]
    const start = isNum(from.start) ? from.start : state.start
    const end = isNum(from.end) ? from.end : state.end
    if (end <= start) throw new Error(`${id}: end must be after start.`)
    const ui = from.ui as { position?: unknown; visible?: unknown } | undefined
    const fx = from.effects as Record<string, unknown> | undefined
    const common = {
      start,
      end,
      rate: isNum(from.rate) ? from.rate : state.rate,
      focal: readFocal(from.focal, state.focal),
      mobileFocal: readFocal(from.mobileFocal, state.mobileFocal),
      ui: {
        position: ui?.position === 'left' || ui?.position === 'center' || ui?.position === 'right' ? ui.position : state.ui.position,
        visible: typeof ui?.visible === 'boolean' ? ui.visible : state.ui.visible,
      },
      effects: {
        mist: isNum(fx?.mist) ? fx.mist : state.effects.mist,
        light: isNum(fx?.light) ? fx.light : state.effects.light,
        scrim: isNum(fx?.scrim) ? fx.scrim : state.effects.scrim,
        ripples: typeof fx?.ripples === 'boolean' ? fx.ripples : state.effects.ripples,
      },
    }
    if (state.kind === 'transition') {
      const next: TransitionState = {
        ...state,
        ...common,
        fastRate: isNum(from.fastRate) ? from.fastRate : state.fastRate,
        uiRevealAt: isNum(from.uiRevealAt) ? clamp(from.uiRevealAt, 0, 1) : state.uiRevealAt,
      }
      states[id] = next
    } else {
      const idle = from.idle as { mode?: unknown; crossfade?: unknown; at?: unknown } | undefined
      let nextIdle = state.idle
      if (idle?.mode === 'loop' && isNum(idle.crossfade)) nextIdle = { mode: 'loop', crossfade: idle.crossfade }
      else if (idle?.mode === 'hold' && isNum(idle.at)) nextIdle = { mode: 'hold', at: clamp(idle.at, start, end) }
      states[id] = { ...state, ...common, idle: nextIdle }
    }
  }
  return { ...base, jumpCrossfade: isNum(obj.jumpCrossfade) ? obj.jumpCrossfade : base.jumpCrossfade, states }
}

/* ---------- director <-> preview frame ---------- */

export type MediaRehearsal = 'normal' | 'stalled' | 'broken'

export interface FrameOptions {
  pace: Pace
  reducedMotion: boolean
  /** 0..2, SpatialEffects intensity. */
  intensity: number
  effects: boolean
  /** The placeholder slab at the state's ui.position. */
  standIn: boolean
  /** Mount the real BookingContainer on the mock adapter (when it exists). */
  realBooking: boolean
  failMode: MockFailMode | null
  /** While scrubbing, take crop, effects and placement from the state under the playhead. */
  followPlayhead: boolean
  media: MediaRehearsal
}

export const defaultFrameOptions: FrameOptions = {
  pace: 'cinematic',
  reducedMotion: false,
  intensity: 1,
  effects: true,
  standIn: true,
  realBooking: false,
  failMode: null,
  followPlayhead: true,
  media: 'normal',
}

export type FrameCommand =
  | { name: 'scrub'; time: number }
  /** Free-run from `from` at `speed` x; speed null pauses. */
  | { name: 'play'; from: number; speed: number | null }
  | { name: 'rest'; id: RestStateId }
  | { name: 'goTo'; id: RestStateId }
  | { name: 'playInto'; id: TransitionStateId }
  | { name: 'skip' }

export type DirectorMessage =
  | { source: 'flow-director'; type: 'sync'; manifest: MediaManifest; options: FrameOptions }
  | { source: 'flow-director'; type: 'command'; command: FrameCommand }

export interface FrameStatus {
  snapshot: CinematicSnapshot
  /** What the stage's own media query decided. */
  crop: 'mobile' | 'wide'
  /** The film file the engine chose for this viewport. */
  videoSrc: string
  viewport: { width: number; height: number }
  playing: boolean
  scrubbing: boolean
  /** The state the picture is dressed as (differs from snapshot.state while scrubbing with follow on). */
  shownState: CinematicStateId
  uiShown: boolean
  realBooking: 'off' | 'missing' | 'loading' | 'mounted'
}

export type FrameMessage =
  | { source: 'flow-frame'; type: 'hello' }
  /** The stage is mounted and listening for commands (again after a media rehearsal change). */
  | { source: 'flow-frame'; type: 'ready' }
  | { source: 'flow-frame'; type: 'status'; status: FrameStatus }
  | { source: 'flow-frame'; type: 'key'; key: string; code: string; shift: boolean; ctrl: boolean }

export const PREVIEW_QUERY = 'frame'
