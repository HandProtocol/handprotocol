import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createKohsiAdapter } from './kohsi.ts'
import { BookingError } from './types.ts'
import type { BookingRequest } from './types.ts'

/* A fake fetch that replays documented Kohsi answers and records what it was sent. */
interface Call {
  url: string
  init: RequestInit
}

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function fake(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init })
    return handler(String(input), init)
  }) as typeof fetch
  return { calls, fetchFn }
}

const ok = (data: unknown) => ({ ok: true, data, meta: { requestId: 'r1' } })
const fail = (code: string, details: unknown = []) => ({ ok: false, error: { code, message: `wire message for ${code}`, details }, meta: { requestId: 'r2' } })

const SERVICES = [
  {
    key: 'call-15', name: '15-minute call', description: 'A quick call.', mode: 'request', slotKind: 'steps', durationMin: 15, locationKind: 'remote', intake: [],
    copy: { confirmWithin: 'koH confirms every request, usually the same day.', whatToExpect: '' },
  },
  {
    key: 'session-60', name: '60-minute working session', description: 'An hour.', mode: 'request', slotKind: 'steps', durationMin: 60, locationKind: 'remote',
    intake: [{ key: 'topic', label: 'What should we work on?', type: 'textarea', required: false, stage: 'details', max: 600, placeholder: '', options: [] }],
    copy: { confirmWithin: 'koH confirms every request, usually within a day.' },
    priceText: 'Free', deposit: { amountText: '$20' },
  },
  {
    key: 'fix', name: 'Fix', description: '', mode: 'instant', durationMin: 30,
    intake: [
      { key: 'cell', label: 'Cell', type: 'tel', required: true },
      { key: 'kind', label: 'Kind', type: 'multi', required: false, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
      { key: 'ok', label: 'OK?', type: 'checkbox', required: true },
      { key: 'code', label: 'Code', type: 'pattern', required: false },
      { key: 'size', label: 'Size', type: 'select', required: false, options: ['s', { value: 'm', label: '' }] },
    ],
  },
]

const SLOTS = {
  timezone: 'America/Chicago', today: '2026-12-01', last: '2026-12-31',
  days: [
    { date: '2026-12-03', weekday: 'thu', times: [{ label: null, i18n: null, id: '10:30', kind: 'time', startsAt: '2026-12-03T16:30:00.000Z', endsAt: '2026-12-03T16:45:00.000Z', localStart: '10:30', localEnd: '10:45' }] },
    { date: '2026-12-02', weekday: 'wed', times: [{ label: null, i18n: null, id: '10:00', kind: 'time', startsAt: '2026-12-02T16:00:00.000Z', endsAt: '2026-12-02T16:15:00.000Z', localStart: '10:00', localEnd: '10:15' }] },
  ],
}

const REQUEST: BookingRequest = {
  serviceKey: 'session-60',
  slot: { date: '2026-12-02', timeId: '10:00', startsAt: '2026-12-02T16:00:00.000Z', endsAt: '2026-12-02T17:00:00.000Z' },
  customer: { name: '  Ada  ', email: ' ada@example.com ', phone: '' },
  note: '  hello ',
  intake: { topic: ' the plan ', empty: '  ' },
  idempotencyKey: 'key-1',
}

const CREATED = {
  booking: { id: 'bk_1', status: 'requested', serviceKey: 'session-60', startsAt: '2026-12-02T16:00:00.000Z', endsAt: '2026-12-02T17:00:00.000Z', timezone: 'America/Chicago', localStartsAt: '2026-12-02T10:00', localEndsAt: '2026-12-02T11:00', windowLabel: null },
  manageToken: 'tok/abc',
}

const adapterWith = (fetchFn: typeof fetch, timeoutMs?: number) => createKohsiAdapter({ api: 'https://kohsi.test/', key: 'kohsi_pk_test', fetch: fetchFn, ...(timeoutMs ? { timeoutMs } : {}) })

async function rejection(promise: Promise<unknown>): Promise<BookingError> {
  let caught: unknown = null
  try {
    await promise
  } catch (error) {
    caught = error
  }
  if (!(caught instanceof BookingError)) throw new assert.AssertionError({ message: `expected a BookingError, got ${String(caught)}` })
  return caught
}

test('identity: kohsi, not a mock, koh.lol', () => {
  const adapter = adapterWith(fake(() => reply(200, ok([]))).fetchFn)
  assert.equal(adapter.id, 'kohsi')
  assert.equal(adapter.isMock, false)
  assert.equal(adapter.businessName, 'koh.lol')
})

test('listServices: auth header, path, and mapping', async () => {
  const { calls, fetchFn } = fake(() => reply(200, ok(SERVICES)))
  const services = await adapterWith(fetchFn).listServices()
  assert.equal(calls[0].url, 'https://kohsi.test/v1/services')
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer kohsi_pk_test')
  assert.equal(calls[0].init.method, 'GET')
  const [call, session, fix] = services
  assert.deepEqual(call, {
    key: 'call-15', name: '15-minute call', description: 'A quick call.', durationMin: 15, mode: 'request',
    confirmNote: 'koH confirms every request, usually the same day.', intake: [], needsPhone: false,
  })
  assert.equal(session.priceText, 'Free')
  assert.equal(session.depositText, '$20')
  assert.equal(session.confirmNote, 'koH confirms every request, usually within a day.')
  assert.deepEqual(session.intake, [{ key: 'topic', label: 'What should we work on?', type: 'textarea', required: false, max: 600 }])
  assert.equal(session.needsPhone, false)
  // A required tel field means the service needs a phone; checkbox -> boolean; multi -> select with values; pattern -> text.
  assert.equal(fix.mode, 'instant')
  assert.equal(fix.needsPhone, true)
  assert.deepEqual(fix.intake.map((f) => f.type), ['tel', 'select', 'boolean', 'text', 'select'])
  assert.deepEqual(fix.intake[4].options, [{ value: 's', label: 's' }, { value: 'm', label: 'm' }], 'a missing label falls back to the value')
  assert.deepEqual(fix.intake[1].options, [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }])
})

test('getAvailability: query, flattening days to slots, keeping date and timeId', async () => {
  const { calls, fetchFn } = fake(() => reply(200, ok(SLOTS)))
  const answer = await adapterWith(fetchFn).getAvailability('call 15', { from: '2026-11-30', to: '2027-01-05' })
  assert.equal(calls[0].url, 'https://kohsi.test/v1/services/call%2015/slots?from=2026-11-30&to=2027-01-05')
  assert.equal(answer.timezone, 'America/Chicago')
  assert.equal(answer.from, '2026-12-01') // today, the backend's first bookable date
  assert.equal(answer.to, '2026-12-31') // last
  assert.deepEqual(answer.slots, [
    { date: '2026-12-02', timeId: '10:00', startsAt: '2026-12-02T16:00:00.000Z', endsAt: '2026-12-02T16:15:00.000Z' },
    { date: '2026-12-03', timeId: '10:30', startsAt: '2026-12-03T16:30:00.000Z', endsAt: '2026-12-03T16:45:00.000Z' },
  ])
})

test('createBooking: headers and body (trimmed, no honeypot, no blanks)', async () => {
  const { calls, fetchFn } = fake(() => reply(201, ok(CREATED)))
  const result = await adapterWith(fetchFn).createBooking(REQUEST)
  const headers = calls[0].init.headers as Record<string, string>
  assert.equal(calls[0].url, 'https://kohsi.test/v1/bookings')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(headers['Idempotency-Key'], 'key-1')
  assert.equal(headers['Content-Type'], 'application/json')
  const body = JSON.parse(String(calls[0].init.body))
  assert.deepEqual(body, {
    serviceKey: 'session-60', date: '2026-12-02', timeId: '10:00',
    customer: { name: 'Ada', lang: 'en', email: 'ada@example.com' },
    intake: { topic: 'the plan' }, note: 'hello',
  })
  assert.equal('website' in body, false)
  assert.deepEqual(result, {
    id: 'bk_1', status: 'requested', serviceKey: 'session-60', startsAt: '2026-12-02T16:00:00.000Z', endsAt: '2026-12-02T17:00:00.000Z',
    timezone: 'America/Chicago', manageUrl: 'https://kohsi.test/manage/tok%2Fabc',
  })
})

test('createBooking: another: true is sent only when asked', async () => {
  const { calls, fetchFn } = fake(() => reply(201, ok(CREATED)))
  await adapterWith(fetchFn).createBooking({ ...REQUEST, another: true })
  assert.equal(JSON.parse(String(calls[0].init.body)).another, true)
})

test('a status other than confirmed is never reported as confirmed', async () => {
  const { fetchFn } = fake(() => reply(201, ok({ ...CREATED, booking: { ...CREATED.booking, status: 'pending' } })))
  assert.equal((await adapterWith(fetchFn).createBooking(REQUEST)).status, 'requested')
  const confirmed = fake(() => reply(201, ok({ ...CREATED, booking: { ...CREATED.booking, status: 'confirmed' } })))
  assert.equal((await adapterWith(confirmed.fetchFn).createBooking(REQUEST)).status, 'confirmed')
})

const ERROR_CASES: Array<{ name: string; status: number; body: unknown; headers?: Record<string, string>; code: string; retryable: boolean; fields?: Record<string, string> }> = [
  { name: '409 slot_unavailable', status: 409, body: fail('slot_unavailable'), code: 'slot_unavailable', retryable: false },
  { name: '422 past', status: 422, body: fail('past'), code: 'slot_unavailable', retryable: false },
  { name: '409 already_requested', status: 409, body: fail('already_requested', [{ field: 'find', code: 'path', message: '/find' }]), code: 'already_requested', retryable: false },
  { name: '429 rate_limited, short wait', status: 429, body: fail('rate_limited'), headers: { 'Retry-After': '30' }, code: 'rate_limited', retryable: true },
  { name: '429 rate_limited, daily cap', status: 429, body: fail('rate_limited'), headers: { 'Retry-After': '40000' }, code: 'rate_limited', retryable: false },
  {
    name: '400 validation_failed', status: 400,
    body: fail('validation_failed', [{ field: 'customer.email', code: 'invalid', message: 'x' }, { field: 'customer.name', code: 'required', message: 'x' }, { field: 'intake.topic', code: 'too_long', message: 'x' }]),
    code: 'validation', retryable: false, fields: { email: 'That email does not look right.', name: 'Add your name.', 'intake.topic': 'That is too long.' },
  },
  { name: '400 validation_failed on the time itself', status: 400, body: fail('validation_failed', [{ field: 'timeId', code: 'invalid', message: 'x' }]), code: 'slot_unavailable', retryable: false },
  { name: '409 service_inactive', status: 409, body: fail('service_inactive'), code: 'unavailable', retryable: false },
  { name: '409 idempotency_in_progress', status: 409, body: fail('idempotency_in_progress'), code: 'unavailable', retryable: true },
  { name: '500 internal_error', status: 500, body: fail('internal_error'), code: 'unavailable', retryable: true },
  { name: '502 not JSON (a proxy page)', status: 502, body: '<html>Bad gateway</html>', code: 'unavailable', retryable: true },
  { name: '401 unauthorized', status: 401, body: fail('unauthorized'), code: 'unavailable', retryable: false },
  { name: '422 idempotency_mismatch', status: 422, body: fail('idempotency_mismatch'), code: 'unknown', retryable: false },
]

for (const c of ERROR_CASES) {
  test(`createBooking error: ${c.name}`, async () => {
    const { fetchFn } = fake(() => reply(c.status, c.body, c.headers))
    const error = await rejection(adapterWith(fetchFn).createBooking(REQUEST))
    assert.equal(error.code, c.code)
    assert.equal(error.retryable, c.retryable)
    if (c.fields) assert.deepEqual(error.fields, c.fields)
    // Plain words for a visitor: no wire codes, no em dashes.
    assert.ok(error.message.length > 0 && error.message.length < 90, error.message)
    assert.ok(!/—/.test(error.message), error.message)
    assert.ok(!/_/.test(error.message), error.message)
    assert.ok(!error.message.includes('wire message'), error.message)
  })
}

test('network failure', async () => {
  const { fetchFn } = fake(() => {
    throw new TypeError('Failed to fetch')
  })
  const error = await rejection(adapterWith(fetchFn).createBooking(REQUEST))
  assert.equal(error.code, 'network')
  assert.equal(error.retryable, true)
})

/** A fetch that never answers until aborted, like a hung connection. */
function hanging() {
  return fake((_url, init) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      const error = new Error('The operation was aborted')
      error.name = 'AbortError'
      reject(error)
    })
  }))
}

test('timeout: the adapter gives up and says so', async () => {
  const { fetchFn } = hanging()
  const started = Date.now()
  const error = await rejection(adapterWith(fetchFn, 50).createBooking(REQUEST))
  assert.equal(error.code, 'network')
  assert.equal(error.retryable, true)
  assert.match(error.message, /too long/)
  assert.ok(Date.now() - started < 2000)
})

test('a caller abort is passed through as an AbortError, not a BookingError', async () => {
  const { fetchFn } = hanging()
  const controller = new AbortController()
  const pending = adapterWith(fetchFn, 5000).listServices(controller.signal)
  controller.abort()
  await assert.rejects(pending, (error: Error) => error.name === 'AbortError' && !(error instanceof BookingError))
  const already = new AbortController()
  already.abort()
  await assert.rejects(adapterWith(fetchFn).getAvailability('call-15', { from: '2026-12-01', to: '2026-12-31' }, already.signal), { name: 'AbortError' })
})

test('boot errors read plainly too', async () => {
  const { fetchFn } = fake(() => reply(403, fail('forbidden')))
  const error = await rejection(adapterWith(fetchFn).listServices())
  assert.equal(error.code, 'unavailable')
  assert.equal(error.retryable, false)
  const garbage = fake(() => reply(200, { ok: true, data: { not: 'a list' } }))
  assert.equal((await rejection(adapterWith(garbage.fetchFn).listServices())).code, 'unavailable')
})
