import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMockAdapter } from './mock.ts'
import { BookingError } from './types.ts'
import type { BookingRequest } from './types.ts'
import { formatTime, weekdayOf } from './time.ts'

// Tuesday 2026-12-01, 09:00 in Chicago.
const NOW = Date.parse('2026-12-01T15:00:00Z')
const base = { delayMs: 0, now: () => NOW }

async function firstSlot(adapter: ReturnType<typeof createMockAdapter>, key = 'call-30') {
  const answer = await adapter.getAvailability(key, { from: '2026-12-01', to: '2026-12-31' })
  return answer.slots[0]
}

function requestFor(slot: BookingRequest['slot'], extra: Partial<BookingRequest> = {}): BookingRequest {
  return { serviceKey: 'call-30', slot, customer: { name: 'Ada', email: 'ada@example.com' }, idempotencyKey: 'k1', ...extra }
}

test('it says it is a mock', () => {
  const adapter = createMockAdapter(base)
  assert.equal(adapter.id, 'mock')
  assert.equal(adapter.isMock, true)
})

test('the same three services as Kohsi, all requests', async () => {
  const services = await createMockAdapter(base).listServices()
  assert.deepEqual(services.map((s) => s.key), ['call-15', 'call-30', 'session-60'])
  assert.ok(services.every((s) => s.mode === 'request' && s.confirmNote && !s.needsPhone))
  assert.deepEqual((await createMockAdapter({ ...base, serviceKeys: ['call-15'] }).listServices()).map((s) => s.key), ['call-15'])
})

test('availability: weekday hours in Chicago, lead time, horizon, deterministic', async () => {
  const adapter = createMockAdapter(base)
  const answer = await adapter.getAvailability('call-30', { from: '2026-11-30', to: '2026-12-30' })
  assert.equal(answer.timezone, 'America/Chicago')
  assert.equal(answer.from, '2026-12-01')
  assert.equal(answer.to, '2026-12-30')
  assert.ok(answer.slots.length > 50)
  for (const slot of answer.slots) {
    const day = weekdayOf(slot.date)
    assert.ok(day >= 1 && day <= 5, `${slot.date} is a weekday`)
    assert.ok(slot.timeId >= '10:00' && slot.timeId < (day === 5 ? '15:00' : '17:00'))
    assert.ok(Date.parse(slot.startsAt) >= NOW + 12 * 3600_000, 'lead time')
    assert.equal(formatTime(slot.startsAt, 'America/Chicago', 'en-GB'), slot.timeId)
  }
  assert.ok(answer.slots.every((s) => s.date !== '2026-12-01'), 'today is inside the lead time')
  const again = await createMockAdapter(base).getAvailability('call-30', { from: '2026-11-30', to: '2026-12-30' })
  const horizon = await createMockAdapter(base).getAvailability('call-30', { from: '2026-12-20', to: '2027-01-15' })
  assert.equal(horizon.to, '2026-12-31', 'horizon: 30 days')
  assert.ok(horizon.slots.every((s) => s.date <= '2026-12-31'))
  await assert.rejects(adapter.getAvailability('call-30', { from: '2026-12-01', to: '2027-01-01' }), (e: BookingError) => e.code === 'validation')
  assert.deepEqual(again, answer)
  // Some times are taken: fewer than a full grid.
  const dec2 = answer.slots.filter((s) => s.date === '2026-12-02')
  assert.ok(dec2.length < 14 && dec2.length > 0)
})

test('fail: boot fails once, then works', async () => {
  const adapter = createMockAdapter({ ...base, fail: 'boot' })
  await assert.rejects(adapter.listServices(), (e: BookingError) => e.code === 'network')
  assert.equal((await adapter.listServices()).length, 3)
})

test('fail: slot_unavailable takes that slot away', async () => {
  const adapter = createMockAdapter({ ...base, fail: 'slot_unavailable' })
  const slot = await firstSlot(adapter)
  await assert.rejects(adapter.createBooking(requestFor(slot)), (e: BookingError) => e.code === 'slot_unavailable')
  const next = await firstSlot(adapter)
  assert.notEqual(next.startsAt, slot.startsAt)
  const result = await adapter.createBooking(requestFor(next, { idempotencyKey: 'k2' }))
  assert.equal(result.status, 'requested')
  assert.equal(result.manageUrl, undefined)
})

test('fail: network fails the first try of a key; the retry with the same key succeeds', async () => {
  const adapter = createMockAdapter({ ...base, fail: 'network' })
  const slot = await firstSlot(adapter)
  await assert.rejects(adapter.createBooking(requestFor(slot)), (e: BookingError) => e.code === 'network' && e.retryable)
  const result = await adapter.createBooking(requestFor(slot))
  assert.equal(result.status, 'requested')
  // The same key replays the same answer.
  assert.deepEqual(await adapter.createBooking(requestFor(slot)), result)
})

test('fail: already_requested until sent with another', async () => {
  const adapter = createMockAdapter({ ...base, fail: 'already_requested' })
  const slot = await firstSlot(adapter)
  await assert.rejects(adapter.createBooking(requestFor(slot)), (e: BookingError) => e.code === 'already_requested')
  await assert.rejects(adapter.createBooking(requestFor(slot)), (e: BookingError) => e.code === 'already_requested')
  assert.equal((await adapter.createBooking(requestFor(slot, { another: true, idempotencyKey: 'k2' }))).status, 'requested')
})

test('fail: validation, rate_limited and availability each fail once', async () => {
  const v = createMockAdapter({ ...base, fail: 'validation' })
  const slot = await firstSlot(v)
  await assert.rejects(v.createBooking(requestFor(slot)), (e: BookingError) => e.code === 'validation' && e.fields.email !== undefined)
  const r = createMockAdapter({ ...base, fail: 'rate_limited' })
  await assert.rejects(r.createBooking(requestFor(slot)), (e: BookingError) => e.code === 'rate_limited')
  const a = createMockAdapter({ ...base, fail: 'availability' })
  await assert.rejects(a.getAvailability('call-15', { from: '2026-12-01', to: '2026-12-31' }))
  assert.ok((await a.getAvailability('call-15', { from: '2026-12-01', to: '2026-12-31' })).slots.length > 0)
})

test('a realistic delay by default, and it honours abort', async () => {
  const adapter = createMockAdapter({ now: () => NOW })
  const started = Date.now()
  await adapter.listServices()
  const took = Date.now() - started
  assert.ok(took >= 290 && took <= 900, `took ${took} ms`)
  const controller = new AbortController()
  const pending = adapter.listServices(controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})
