import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultPreferences, migrateV1 } from './preferences.ts'

test('the film plays by default: motion is full for a new visitor', () => {
  assert.equal(defaultPreferences.motion, 'full')
})

test('version 1 prefs: auto (the old default) becomes full, and nothing else is lost', () => {
  const before = { sound: true, motion: 'auto', pace: 'fast', seenIntro: true, express: true }
  assert.deepEqual(migrateV1(before), { sound: true, motion: 'full', pace: 'fast', seenIntro: true, express: true })
})

test('version 1 prefs: a visitor who chose reduced or full keeps it', () => {
  assert.equal(migrateV1({ motion: 'reduced' }).motion, 'reduced')
  assert.equal(migrateV1({ motion: 'full' }).motion, 'full')
})

test('version 1 prefs: malformed fields fall back to the defaults', () => {
  assert.deepEqual(migrateV1({ motion: 'sideways', sound: 'yes' }), defaultPreferences)
  assert.deepEqual(migrateV1(null), defaultPreferences)
})

/** A stored record read the way the page reads it, in a fresh copy of the module. */
async function readWith(stored: unknown) {
  const data = new Map<string, string>([['kohlol.flow.prefs', JSON.stringify(stored)]])
  const g = globalThis as Record<string, unknown>
  g.window = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) },
    matchMedia: () => ({ matches: true }), // the system asks for reduced motion
  }
  try {
    const fresh = (await import(`./preferences.ts?case=${Math.random()}`)) as typeof import('./preferences.ts')
    return fresh.getPreferences()
  } finally {
    delete g.window
  }
}

test('a returning visitor on version 1 gets the film even with the system set to reduce motion', async () => {
  const snap = await readWith({ v: 1, prefs: { sound: true, motion: 'auto', pace: 'fast', seenIntro: true, express: false } })
  assert.equal(snap.prefs.motion, 'full')
  assert.equal(snap.prefs.sound, true)
  assert.equal(snap.prefs.pace, 'fast')
  assert.equal(snap.prefs.seenIntro, true)
  assert.equal(snap.reducedMotion, false)
})

test('the in-page reduced setting still keeps to stills', async () => {
  const snap = await readWith({ v: 2, prefs: { motion: 'reduced' } })
  assert.equal(snap.reducedMotion, true)
})

test('an explicit auto chosen on version 2 follows the system again', async () => {
  const snap = await readWith({ v: 2, prefs: { motion: 'auto' } })
  assert.equal(snap.prefs.motion, 'auto')
  assert.equal(snap.reducedMotion, true)
})
