import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultPreferences, migrateOld } from './preferences.ts'

test('the film plays by default: motion is full for a new visitor, and not counted as their choice', () => {
  assert.equal(defaultPreferences.motion, 'full')
  assert.equal(defaultPreferences.motionChosen, false)
})

test('older prefs: auto becomes full, and nothing else is lost', () => {
  const before = { sound: true, motion: 'auto', pace: 'fast', seenIntro: true, express: true }
  assert.deepEqual(migrateOld(before), { sound: true, motion: 'full', motionChosen: false, pace: 'fast', seenIntro: true, express: true })
})

test('older prefs: a visitor who chose reduced keeps it; full was everyone\'s default, so it is not a choice', () => {
  assert.equal(migrateOld({ motion: 'reduced' }).motion, 'reduced')
  assert.equal(migrateOld({ motion: 'reduced' }).motionChosen, true)
  assert.equal(migrateOld({ motion: 'full' }).motion, 'full')
  assert.equal(migrateOld({ motion: 'full' }).motionChosen, false)
})

test('older prefs: malformed fields fall back to the defaults', () => {
  assert.deepEqual(migrateOld({ motion: 'sideways', sound: 'yes' }), defaultPreferences)
  assert.deepEqual(migrateOld(null), defaultPreferences)
})

/** A stored record read the way the page reads it, in a fresh copy of the module. */
async function readWith(stored: unknown, systemReduces: boolean) {
  const data = new Map<string, string>(stored ? [['kohlol.flow.prefs', JSON.stringify(stored)]] : [])
  const g = globalThis as Record<string, unknown>
  g.window = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) },
    matchMedia: () => ({ matches: systemReduces }),
  }
  try {
    const fresh = (await import(`./preferences.ts?case=${Math.random()}`)) as typeof import('./preferences.ts')
    const before = fresh.getPreferences()
    fresh.setPreferences({ motion: 'full', motionChosen: true })
    const afterOn = fresh.getPreferences()
    return { ...before, afterOn, stored: JSON.parse(data.get('kohlol.flow.prefs') ?? 'null') }
  } finally {
    delete g.window
  }
}

test('a system set to reduce motion is asked first, and nothing moves until the visitor chooses', async () => {
  for (const stored of [null, { v: 1, prefs: { motion: 'auto' } }, { v: 2, prefs: { motion: 'full', seenIntro: true } }, { v: 2, prefs: { motion: 'auto' } }]) {
    const snap = await readWith(stored, true)
    assert.equal(snap.askFirst, true)
    assert.equal(snap.reducedMotion, true)
    assert.equal(snap.afterOn.askFirst, false)
    assert.equal(snap.afterOn.reducedMotion, false)
    assert.deepEqual([snap.stored.v, snap.stored.prefs.motion, snap.stored.prefs.motionChosen], [3, 'full', true])
  }
})

test('a choice is not asked for again', async () => {
  const on = await readWith({ v: 3, prefs: { motion: 'full', motionChosen: true } }, true)
  assert.deepEqual([on.askFirst, on.reducedMotion], [false, false])
  const off = await readWith({ v: 3, prefs: { motion: 'reduced', motionChosen: true } }, true)
  assert.deepEqual([off.askFirst, off.reducedMotion], [false, true])
})

test('everybody else gets the film without being asked, unless they turned it off', async () => {
  const fresh = await readWith(null, false)
  assert.deepEqual([fresh.askFirst, fresh.reducedMotion], [false, false])
  const off = await readWith({ v: 2, prefs: { motion: 'reduced' } }, false)
  assert.deepEqual([off.askFirst, off.reducedMotion], [false, true])
})
