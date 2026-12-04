/**
 * Visitor preferences: one tiny external store shared by every component that
 * calls usePreferences(), persisted to localStorage. The film plays by default ('full');
 * only the 'auto' setting follows the system's prefers-reduced-motion (live).
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { Pace } from '../cinematic/types'
import type { MotionSetting, Preferences, PreferencesApi } from './types'

const STORAGE_KEY = 'kohlol.flow.prefs'
/**
 * 2: the film plays by default (motion 'full'), whatever the system's reduce-motion setting says;
 * koH's call, so phones get the film rather than stills. Version 1 stored 'auto' as its default,
 * so a stored 'auto' from then is read as 'full'; the rest of a version 1 record is kept.
 * 'auto' (follow the system) and 'reduced' stay one tap away in the corner controls.
 */
const VERSION = 2
const REDUCE_QUERY = '(prefers-reduced-motion: reduce)'

export const defaultPreferences: Preferences = {
  sound: false,
  motion: 'full',
  pace: 'cinematic',
  seenIntro: false,
  express: false,
}

interface Snapshot {
  prefs: Preferences
  reducedMotion: boolean
}

const MOTIONS: readonly MotionSetting[] = ['auto', 'full', 'reduced']
const PACES: readonly Pace[] = ['cinematic', 'fast']

/** Keep only fields that are present and well formed; anything else falls back to the default. */
function sanitize(raw: unknown): Preferences {
  const out = { ...defaultPreferences }
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  if (typeof r.sound === 'boolean') out.sound = r.sound
  if (typeof r.motion === 'string' && (MOTIONS as readonly string[]).includes(r.motion)) out.motion = r.motion as MotionSetting
  if (typeof r.pace === 'string' && (PACES as readonly string[]).includes(r.pace)) out.pace = r.pace as Pace
  if (typeof r.seenIntro === 'boolean') out.seenIntro = r.seenIntro
  if (typeof r.express === 'boolean') out.express = r.express
  return out
}

/** Version 1 to 2: 'auto' was the default then, so it becomes the new default; everything else carries over. */
export function migrateV1(raw: unknown): Preferences {
  const prefs = sanitize(raw)
  return prefs.motion === 'auto' ? { ...prefs, motion: 'full' } : prefs
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function readStored(): Preferences {
  try {
    const raw = storage()?.getItem(STORAGE_KEY)
    if (!raw) return { ...defaultPreferences }
    const parsed = JSON.parse(raw) as { v?: unknown; prefs?: unknown }
    if (parsed?.v === VERSION) return sanitize(parsed.prefs)
    if (parsed?.v === 1) return migrateV1(parsed.prefs)
    return { ...defaultPreferences }
  } catch {
    return { ...defaultPreferences }
  }
}

function writeStored(prefs: Preferences): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify({ v: VERSION, prefs }))
  } catch {
    // Private mode or quota: the choice still holds for this visit.
  }
}

function systemReduced(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.(REDUCE_QUERY).matches
  } catch {
    return false
  }
}

function resolve(prefs: Preferences, system: boolean): boolean {
  return prefs.motion === 'reduced' || (prefs.motion === 'auto' && system)
}

let prefs: Preferences | null = null
let system = false
let snapshot: Snapshot | null = null
const listeners = new Set<() => void>()
let detach: (() => void) | null = null

function current(): Snapshot {
  if (!snapshot) {
    prefs = readStored()
    system = systemReduced()
    snapshot = { prefs, reducedMotion: resolve(prefs, system) }
  }
  return snapshot
}

function publish(next: Preferences): void {
  const same =
    prefs &&
    prefs.sound === next.sound &&
    prefs.motion === next.motion &&
    prefs.pace === next.pace &&
    prefs.seenIntro === next.seenIntro &&
    prefs.express === next.express
  const reducedMotion = resolve(next, system)
  if (same && snapshot && snapshot.reducedMotion === reducedMotion) return
  prefs = next
  snapshot = { prefs: next, reducedMotion }
  for (const l of listeners) l()
}

function attach(): void {
  if (detach || typeof window === 'undefined') return
  const offs: Array<() => void> = []
  // The system setting may have changed while nobody was listening.
  const was = system
  system = systemReduced()
  if (prefs && was !== system) publish(prefs)
  try {
    const mq = window.matchMedia?.(REDUCE_QUERY)
    if (mq) {
      const onChange = () => {
        system = mq.matches
        if (prefs) publish(prefs)
      }
      mq.addEventListener('change', onChange)
      offs.push(() => mq.removeEventListener('change', onChange))
    }
  } catch {
    // No matchMedia: treat the system as not asking for reduced motion.
  }
  // Another tab changed the preferences.
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) publish(readStored())
  }
  window.addEventListener('storage', onStorage)
  offs.push(() => window.removeEventListener('storage', onStorage))
  detach = () => offs.forEach((off) => off())
}

function subscribe(listener: () => void): () => void {
  current()
  listeners.add(listener)
  attach()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && detach) {
      detach()
      detach = null
    }
  }
}

const serverSnapshot: Snapshot = { prefs: defaultPreferences, reducedMotion: false }

/** Read the preferences outside React (the engine bootstrap, the sound layer). */
export function getPreferences(): Snapshot {
  return current()
}

export function setPreferences(patch: Partial<Preferences>): void {
  const next = sanitize({ ...current().prefs, ...patch })
  writeStored(next)
  publish(next)
}

export function usePreferences(): PreferencesApi {
  const snap = useSyncExternalStore(subscribe, current, () => serverSnapshot)
  return useMemo(
    () => ({ prefs: snap.prefs, reducedMotion: snap.reducedMotion, set: setPreferences }),
    [snap],
  )
}
