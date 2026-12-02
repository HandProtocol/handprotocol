import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bookingReducer,
  canContinue,
  dayKnown,
  initialFlowState,
  nextAttempt,
  parseSaved,
  plannedRanges,
  requestOf,
  signatureOf,
  snapshotOf,
  validateDetails,
} from './bookingLogic.ts'
import type { FlowAction, FlowState } from './bookingLogic.ts'
import { BookingError } from './types.ts'
import type { Availability, Service, TimeSlot } from './types.ts'
import { zonedTimeToUtc } from './time.ts'

const CHI = 'America/Chicago'
const TODAY = '2026-12-01'

const service = (key: string, durationMin: number, extra: Partial<Service> = {}): Service => ({
  key, name: key, description: '', durationMin, mode: 'request', intake: [], needsPhone: false, ...extra,
})
const A = service('call-15', 15)
const B = service('call-30', 30)
const C = service('session-60', 60, { intake: [{ key: 'topic', label: 'Topic', type: 'textarea', required: true, max: 10 }] })

function slot(date: string, timeId: string, minutes: number): TimeSlot {
  const startsAt = zonedTimeToUtc(date, timeId, CHI)
  return { date, timeId, startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60000).toISOString() }
}

function answer(slots: TimeSlot[], from: string, to: string): Availability {
  return { timezone: CHI, from, to, slots }
}

const run = (state: FlowState, ...actions: FlowAction[]) => actions.reduce(bookingReducer, state)

function start(zone = CHI, services = [A, B, C]): FlowState {
  return run(initialFlowState({ displayZone: zone, today: TODAY }), { type: 'boot/ok', services })
}

/** Load Dec 2026 (and the edges) for a service with the given slots. */
function load(state: FlowState, serviceKey: string, slots: TimeSlot[], range = { from: '2026-11-30', to: '2027-01-01' }): FlowState {
  return run(state, { type: 'availability/start', id: 7 }, { type: 'availability/loaded', serviceKey, range, answer: answer(slots, range.from, range.to) }, { type: 'availability/done', id: 7 })
}

const A_SLOTS = [slot('2026-12-02', '10:00', 15), slot('2026-12-02', '10:15', 15), slot('2026-12-03', '10:00', 15)]
const B_SLOTS = [slot('2026-12-02', '10:00', 30), slot('2026-12-02', '11:00', 30)]
const C_SLOTS = [slot('2026-12-04', '10:00', 60)]

/** At the details step for A on Dec 2 10:00. */
function atDetails(): FlowState {
  let s = run(start(), { type: 'service', key: 'call-15' })
  s = load(s, 'call-15', A_SLOTS)
  return run(s, { type: 'next' }, { type: 'date', date: '2026-12-02' }, { type: 'next' }, { type: 'slot', slot: A_SLOTS[0] }, { type: 'next' })
}

test('boot: several services keep the service step', () => {
  const s = start()
  assert.equal(s.boot, 'ready')
  assert.deepEqual(s.steps, ['service', 'date', 'time', 'details', 'done'])
  assert.equal(s.step, 'service')
  assert.equal(s.service, undefined)
})

test('boot: exactly one service is chosen and its step dropped', () => {
  const s = start(CHI, [B])
  assert.deepEqual(s.steps, ['date', 'time', 'details', 'done'])
  assert.equal(s.step, 'date')
  assert.equal(s.service?.key, 'call-30')
})

test('boot: none, or a failure, is a readable failed boot', () => {
  const empty = start(CHI, [])
  assert.equal(empty.boot, 'failed')
  assert.ok(empty.bootError)
  const failed = run(initialFlowState({ displayZone: CHI, today: TODAY }), { type: 'boot/failed', message: 'Could not load.' })
  assert.equal(failed.boot, 'failed')
  assert.equal(run(failed, { type: 'boot/start' }).bootError, undefined)
})

test('cannot advance an incomplete step', () => {
  let s = start()
  assert.equal(canContinue(s), false)
  assert.equal(run(s, { type: 'next' }).step, 'service')
  s = run(s, { type: 'service', key: 'call-15' })
  assert.equal(canContinue(s), true)
  s = run(s, { type: 'next' })
  assert.equal(s.step, 'date')
  // Slots not loaded yet: a date is not enough.
  s = run(s, { type: 'date', date: '2026-12-02' })
  assert.equal(canContinue(s), false)
  s = load(s, 'call-15', A_SLOTS)
  assert.equal(canContinue(s), true)
  // A closed day is not enough either.
  assert.equal(canContinue(run(s, { type: 'date', date: '2026-12-05' })), false)
  s = run(s, { type: 'next' })
  assert.equal(s.step, 'time')
  assert.equal(run(s, { type: 'next' }).step, 'time')
  s = run(s, { type: 'slot', slot: A_SLOTS[1] }, { type: 'next' })
  assert.equal(s.step, 'details')
  // next() never sends.
  s = run(s, { type: 'customer', patch: { name: 'Ada', email: 'ada@example.com' } })
  assert.equal(canContinue(s), false)
  assert.equal(run(s, { type: 'next' }).step, 'details')
})

test('back and goToStep keep selections; goToStep only goes to earlier steps', () => {
  const s = atDetails()
  assert.equal(s.step, 'details')
  const back = run(s, { type: 'back' })
  assert.equal(back.step, 'time')
  assert.equal(back.slot?.timeId, '10:00')
  const jumped = run(s, { type: 'goto', step: 'service' })
  assert.equal(jumped.step, 'service')
  assert.equal(jumped.date, '2026-12-02')
  assert.equal(run(jumped, { type: 'goto', step: 'details' }).step, 'service', 'not forward')
  assert.equal(run(s, { type: 'goto', step: 'done' }).step, 'details')
})

test('selectDate clears a slot from another day; a slot brings its date', () => {
  let s = atDetails()
  s = run(s, { type: 'goto', step: 'date' }, { type: 'date', date: '2026-12-03' })
  assert.equal(s.slot, undefined)
  assert.equal(s.date, '2026-12-03')
  s = run(s, { type: 'slot', slot: A_SLOTS[0] })
  assert.equal(s.date, '2026-12-02')
})

test('revalidation: changing the service keeps only what still exists', () => {
  let s = atDetails()
  s = load(s, 'call-30', B_SLOTS)
  s = load(s, 'session-60', C_SLOTS)
  // To B: 10:00 on Dec 2 exists (a 30-minute version of it).
  s = run(s, { type: 'goto', step: 'service' }, { type: 'service', key: 'call-30' })
  assert.equal(s.date, '2026-12-02')
  assert.equal(s.slot?.timeId, '10:00')
  assert.equal(s.slot?.endsAt, B_SLOTS[0].endsAt, 'the new service slot, not the old one')
  // Pick B's 11:00, then switch back to A: 11:00 is not open for A, the date still is.
  s = run(s, { type: 'slot', slot: B_SLOTS[1] }, { type: 'service', key: 'call-15' })
  assert.equal(s.slot, undefined)
  assert.equal(s.date, '2026-12-02')
  // To C: nothing on Dec 2, so the date goes too.
  s = run(s, { type: 'slot', slot: A_SLOTS[0] }, { type: 'service', key: 'session-60' })
  assert.equal(s.date, undefined)
  assert.equal(s.slot, undefined)
  assert.equal(s.step, 'service')
  // Answers to another service's questions do not carry over.
  s = run(s, { type: 'intake', key: 'topic', value: 'x' }, { type: 'service', key: 'call-15' })
  assert.deepEqual(s.intake, {})
})

test('revalidation waits for data: an unloaded service keeps the choice until its slots arrive', () => {
  let s = atDetails()
  s = run(s, { type: 'goto', step: 'service' }, { type: 'service', key: 'call-30' })
  assert.equal(s.slot?.timeId, '10:00', 'kept while unknown')
  assert.equal(dayKnown(s, '2026-12-02'), false)
  s = load(s, 'call-30', [B_SLOTS[1]])
  assert.equal(s.slot, undefined)
  assert.equal(s.date, '2026-12-02')
})

test('a slot is never left without its date', () => {
  let s = atDetails()
  s = load(s, 'call-15', [A_SLOTS[2]], { from: '2026-12-01', to: '2026-12-03' })
  assert.equal(s.date, undefined)
  assert.equal(s.slot, undefined)
  assert.equal(s.step, 'date', 'the step falls back to the first incomplete one')
})

test('availability planning: padding, horizon, the 31-day cap, and the cache', () => {
  let s = run(start(), { type: 'service', key: 'call-15' })
  // Business zone unknown: pad a day each side, never before yesterday.
  assert.deepEqual(plannedRanges(s), [{ from: '2026-11-30', to: '2027-01-01' }].flatMap((r) => [{ from: r.from, to: '2026-12-30' }, { from: '2026-12-31', to: r.to }]))
  s = load(s, 'call-15', A_SLOTS, { from: '2026-11-30', to: '2027-01-01' })
  assert.equal(s.businessZone, CHI)
  assert.deepEqual(plannedRanges(s), [])
  // Same zone as the visitor: no padding; only the missing days are asked for.
  s = run(s, { type: 'month', month: '2027-01' })
  assert.deepEqual(plannedRanges(s), [{ from: '2027-01-02', to: '2027-01-31' }])
  // A horizon learned from an answer stops further asks.
  s = run(s, { type: 'availability/loaded', serviceKey: 'call-15', range: { from: '2027-01-02', to: '2027-01-31' }, answer: answer([], '2027-01-02', '2027-01-10') })
  s = run(s, { type: 'month', month: '2027-02' })
  assert.deepEqual(plannedRanges(s), [])
  // Past months are not asked for, and cannot be shown.
  assert.equal(run(s, { type: 'month', month: '2026-11' }).month, '2027-02')
})

test('a visitor far east: slots keyed by the visitor date, ranges padded', () => {
  let s = run(start('Pacific/Kiritimati'), { type: 'service', key: 'call-15' })
  s = load(s, 'call-15', A_SLOTS)
  assert.deepEqual(Object.keys(s.slotsByDay).sort(), ['2026-12-03', '2026-12-04'])
  assert.equal(s.slotsByDay['2026-12-03'][0].date, '2026-12-02')
  s = run(s, { type: 'month', month: '2027-01' })
  assert.equal(plannedRanges(s)[0].from, '2027-01-02', 'Dec 31 and Jan 1 already known')
})

test('the month moves on by itself once when nothing is open in it', () => {
  let s = run(start(), { type: 'service', key: 'call-15' })
  s = load(s, 'call-15', [])
  assert.equal(s.month, '2027-01')
  s = load(s, 'call-15', [], { from: '2027-01-02', to: '2027-01-31' })
  assert.equal(s.month, '2027-01', 'only once')
})

test('slot_unavailable: back to the time step, the dead slot gone, the day fetched again, the error kept', () => {
  let s = atDetails()
  s = run(s, { type: 'customer', patch: { name: 'Ada', email: 'ada@example.com' } }, { type: 'submit/start' })
  const error = new BookingError('slot_unavailable', 'That time is not open any more. Pick another.')
  s = run(s, { type: 'submit/slot-gone', error, slot: A_SLOTS[0], serviceKey: 'call-15' })
  assert.equal(s.step, 'time')
  assert.equal(s.slot, undefined)
  assert.equal(s.date, '2026-12-02')
  assert.equal(s.submit, 'failed')
  assert.equal(s.submitError, error)
  assert.deepEqual(s.slotsByDay['2026-12-02'].map((x) => x.timeId), ['10:15'])
  assert.deepEqual(plannedRanges(s), [{ from: '2026-12-02', to: '2026-12-02' }])
  // The refetch says the whole day is gone now: back to the date step.
  s = load(s, 'call-15', [], { from: '2026-12-02', to: '2026-12-02' })
  assert.equal(s.date, undefined)
  assert.equal(s.step, 'date')
  // Picking a new time clears the error.
  s = run(s, { type: 'slot', slot: A_SLOTS[2] })
  assert.equal(s.submitError, undefined)
  assert.equal(s.submit, 'idle')
})

test('other failures stay on details; editing a field clears its error', () => {
  let s = atDetails()
  s = run(s, { type: 'submit/start' }, { type: 'submit/failed', error: new BookingError('validation', 'Some details need a look.', { fields: { email: 'x', name: 'y' } }) })
  assert.equal(s.step, 'details')
  assert.equal(s.submit, 'failed')
  s = run(s, { type: 'customer', patch: { email: 'a@b.co' } })
  assert.deepEqual(s.submitError?.fields, { name: 'y' })
  s = run(s, { type: 'customer', patch: { name: 'Ada' } })
  assert.equal(s.submitError, undefined)
})

test('success: done, with the result; nothing moves after', () => {
  let s = atDetails()
  const result = { id: 'b1', status: 'requested' as const, serviceKey: 'call-15', startsAt: A_SLOTS[0].startsAt, endsAt: A_SLOTS[0].endsAt, timezone: CHI }
  s = run(s, { type: 'submit/start' }, { type: 'submit/ok', result })
  assert.equal(s.step, 'done')
  assert.equal(s.result, result)
  assert.equal(run(s, { type: 'back' }).step, 'done')
  assert.equal(run(s, { type: 'goto', step: 'date' }).step, 'done')
  assert.equal(run(s, { type: 'service', key: 'call-30' }).service?.key, 'call-15')
  assert.equal(snapshotOf(s), null, 'the result is never saved')
  const fresh = run(s, { type: 'customer', patch: { name: 'Ada', email: 'a@b.co' } }, { type: 'reset' })
  assert.equal(fresh.step, 'service')
  assert.equal(fresh.result, undefined)
  assert.equal(fresh.slot, undefined)
  assert.equal(fresh.customer.name, 'Ada', 'the visitor’s own details stay')
  assert.deepEqual(fresh.cache, {}, 'times are fetched fresh')
})

test('validation: name, email, phone when needed, required intake', () => {
  assert.deepEqual(Object.keys(validateDetails(A, { name: '', email: '' }, {})), ['name', 'email'])
  assert.deepEqual(validateDetails(A, { name: 'Ada', email: 'nope' }, {}), { email: 'That email does not look right.' })
  assert.deepEqual(validateDetails(A, { name: 'Ada', email: 'a@b.co' }, {}), {})
  const phoneService = service('p', 15, { needsPhone: true })
  assert.deepEqual(validateDetails(phoneService, { name: 'Ada', email: 'a@b.co' }, {}), { phone: 'Add a phone number.' })
  assert.deepEqual(validateDetails(phoneService, { name: 'Ada', email: 'a@b.co', phone: '12' }, {}), { phone: 'That phone number does not look right.' })
  assert.deepEqual(validateDetails(C, { name: 'Ada', email: 'a@b.co' }, { topic: '  ' }), { 'intake.topic': 'This one is needed.' })
  assert.deepEqual(validateDetails(C, { name: 'Ada', email: 'a@b.co' }, { topic: 'far too long text' }), { 'intake.topic': 'That is too long.' })
})

test('idempotency: the same payload reuses its key, a changed one gets a new key', () => {
  let s = atDetails()
  s = run(s, { type: 'customer', patch: { name: 'Ada', email: 'ada@example.com' } })
  let minted = 0
  const mint = () => `key-${++minted}`
  const first = nextAttempt(null, signatureOf(requestOf(s)!), mint)
  const retry = nextAttempt(first, signatureOf(requestOf(s)!), mint)
  assert.equal(retry.key, first.key)
  // Whitespace only: the same request, the same key.
  const padded = run(s, { type: 'customer', patch: { name: ' Ada ' } })
  assert.equal(nextAttempt(first, signatureOf(requestOf(padded)!), mint).key, first.key)
  const changed = run(s, { type: 'customer', patch: { email: 'other@example.com' } })
  assert.notEqual(nextAttempt(first, signatureOf(requestOf(changed)!), mint).key, first.key)
  const another = nextAttempt(first, signatureOf(requestOf(s, true)!), mint)
  assert.notEqual(another.key, first.key)
  assert.equal(requestOf(s, true)!.another, true)
})

test('requestOf: trimmed, only this service’s answered questions', () => {
  let s = run(start(), { type: 'service', key: 'session-60' })
  s = load(s, 'session-60', C_SLOTS)
  s = run(s, { type: 'slot', slot: C_SLOTS[0] }, { type: 'customer', patch: { name: ' Ada ', email: ' a@b.co ', phone: ' ' } }, { type: 'intake', key: 'topic', value: ' plan ' }, { type: 'intake', key: 'stray', value: 'x' }, { type: 'note', note: '  ' })
  assert.deepEqual(requestOf(s), { serviceKey: 'session-60', slot: C_SLOTS[0], customer: { name: 'Ada', email: 'a@b.co' }, intake: { topic: 'plan' } })
})

test('a reload restores what is still valid, and only that', () => {
  let s = atDetails()
  s = run(s, { type: 'customer', patch: { name: 'Ada', email: 'ada@example.com' } }, { type: 'note', note: 'hi' })
  const saved = parseSaved(JSON.stringify(snapshotOf(s)))
  assert.equal(saved?.step, 'details')
  // Same slots: right back to details.
  let restored = run(initialFlowState({ displayZone: CHI, today: TODAY }), { type: 'boot/ok', services: [A, B, C], saved })
  assert.equal(restored.service?.key, 'call-15')
  assert.equal(restored.customer.name, 'Ada')
  assert.equal(restored.note, 'hi')
  restored = load(restored, 'call-15', A_SLOTS)
  assert.equal(restored.step, 'details')
  assert.equal(restored.slot?.timeId, '10:00')
  // The slot was taken meanwhile: the date stays, the step falls back to time.
  let gone = run(initialFlowState({ displayZone: CHI, today: TODAY }), { type: 'boot/ok', services: [A, B, C], saved })
  gone = load(gone, 'call-15', A_SLOTS.slice(1))
  assert.equal(gone.slot, undefined)
  assert.equal(gone.step, 'time')
  // The service no longer exists: details survive, choices do not.
  const noService = run(initialFlowState({ displayZone: CHI, today: TODAY }), { type: 'boot/ok', services: [B], saved })
  assert.equal(noService.service?.key, 'call-30')
  assert.equal(noService.slot, undefined)
  assert.equal(noService.customer.email, 'ada@example.com')
  // A day in the past is dropped.
  const past = run(initialFlowState({ displayZone: CHI, today: '2026-12-20' }), { type: 'boot/ok', services: [A, B], saved })
  assert.equal(past.date, undefined)
  // Junk is ignored.
  assert.equal(parseSaved('{nope'), null)
  assert.equal(parseSaved(JSON.stringify({ v: 2 })), null)
  assert.deepEqual(parseSaved(JSON.stringify({ v: 1, slot: { date: 'x' }, step: 'done', date: '2026-12-02' })), { v: 1, date: '2026-12-02' })
})

test('a stale availability answer does not finish the current load', () => {
  let s = run(start(), { type: 'service', key: 'call-15' }, { type: 'availability/start', id: 1 }, { type: 'availability/start', id: 2 })
  s = run(s, { type: 'availability/done', id: 1, error: 'old' })
  assert.equal(s.availability, 'loading')
  s = run(s, { type: 'availability/done', id: 2, error: 'Open times could not load. Try again.' })
  assert.equal(s.availability, 'failed')
})

test('firstDate and lastDate: what the backend has said is bookable, in visitor dates', () => {
  let s = run(start(), { type: 'service', key: 'call-15' })
  assert.equal(s.firstDate, undefined)
  assert.equal(s.lastDate, undefined)
  const range = { from: '2026-11-30', to: '2026-12-30' }
  s = run(s, { type: 'availability/loaded', serviceKey: 'call-15', range, answer: answer(A_SLOTS, '2026-12-01', '2026-12-30') })
  assert.equal(s.firstDate, '2026-12-02', 'the first open slot, everything before it known')
  assert.equal(s.lastDate, undefined, 'no horizon yet')
  const tail = { from: '2026-12-31', to: '2027-01-01' }
  s = run(s, { type: 'availability/loaded', serviceKey: 'call-15', range: tail, answer: answer([], '2026-12-31', '2026-12-31') })
  assert.equal(s.lastDate, '2026-12-03', 'the last open slot, everything after it known')
  // Far east: the same answers land a day later for the visitor.
  let east = run(start('Pacific/Kiritimati'), { type: 'service', key: 'call-15' })
  east = run(east, { type: 'availability/loaded', serviceKey: 'call-15', range, answer: answer(A_SLOTS, '2026-12-01', '2026-12-30') }, { type: 'availability/loaded', serviceKey: 'call-15', range: tail, answer: answer([], '2026-12-31', '2026-12-31') })
  assert.equal(east.firstDate, '2026-12-03')
  assert.equal(east.lastDate, '2026-12-04')
  // Another service with nothing loaded yet: unknown again.
  assert.equal(run(s, { type: 'service', key: 'call-30' }).lastDate, undefined)
})

test('lastDate falls back to where the horizon day reaches when the gap before it is unknown', () => {
  let s = run(start('Asia/Tokyo'), { type: 'service', key: 'call-15' })
  s = run(s, { type: 'availability/loaded', serviceKey: 'call-15', range: { from: '2026-11-30', to: '2026-12-10' }, answer: answer(A_SLOTS, '2026-12-01', '2026-12-10') })
  s = run(s, { type: 'availability/loaded', serviceKey: 'call-15', range: { from: '2026-12-25', to: '2027-01-05' }, answer: answer([], '2026-12-25', '2026-12-31') })
  // Business Dec 31 ends at 2027-01-01 06:00 UTC = 15:00 in Tokyo.
  assert.equal(s.lastDate, '2027-01-01')
})
