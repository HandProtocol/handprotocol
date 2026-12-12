/**
 * The development stand-in. It never touches the network, says `id: 'mock'`
 * and `isMock: true`, and the interface must say so on screen.
 *
 * Availability is generated from koH's weekday hours in America/Chicago
 * (Mon to Thu 10:00 to 17:00, Fri 10:00 to 15:00), one start per service length
 * (15-minute calls every 15 minutes, as Kohsi does), after a
 * lead time and up to a horizon, with a few times taken out by a stable hash
 * so the calendar looks lived-in and is the same on every load.
 *
 * Failure rehearsal (`fail`): every mode fails ONCE and then behaves, so the
 * recovery path can be walked too:
 *   boot               the first listServices
 *   availability       the first getAvailability
 *   slot_unavailable   the first booking (that slot is then gone; the next pick works)
 *   network            the first attempt of each idempotency key (a retry with the same key succeeds)
 *   rate_limited       the first createBooking
 *   validation         the first createBooking (the email is refused)
 *   already_requested  every createBooking until it is sent with `another: true`
 */
import { BookingError } from './types.ts'
import type { Availability, BookingAdapter, BookingResult, Service, TimeSlot } from './types.ts'
import { addDays, diffDays, todayIn, weekdayOf, zonedTimeToUtc } from './time.ts'

export type MockFailMode = 'boot' | 'availability' | 'slot_unavailable' | 'network' | 'rate_limited' | 'validation' | 'already_requested'

export const MOCK_FAIL_MODES: readonly MockFailMode[] = ['boot', 'availability', 'slot_unavailable', 'network', 'rate_limited', 'validation', 'already_requested']

export interface MockAdapterOptions {
  fail?: MockFailMode | null
  /** A fixed delay for every call. Default: 300 to 700 ms, varying. */
  delayMs?: number
  /** The clock. Default Date.now. */
  now?: () => number
  /** Hours before the first bookable time. Default 12. */
  leadHours?: number
  /** Days ahead that can be booked. Default 30. */
  horizonDays?: number
  /** Only some services, e.g. one, to rehearse the single-service flow. */
  serviceKeys?: string[]
}

export const MOCK_TIMEZONE = 'America/Chicago'
/** The grid "taken" times are drawn on. */
const GRID_MIN = 15

/** Weekday (0 = Sunday) -> open and close, business-local. */
const HOURS: Record<number, [string, string]> = {
  1: ['10:00', '17:00'],
  2: ['10:00', '17:00'],
  3: ['10:00', '17:00'],
  4: ['10:00', '17:00'],
  5: ['10:00', '15:00'],
}

export const MOCK_SERVICES: readonly Service[] = [
  {
    key: 'call-15',
    name: '15-minute call',
    description: 'A quick call to say hello or ask one thing.',
    durationMin: 15,
    mode: 'request',
    confirmNote: 'koH confirms every request, usually the same day.',
    intake: [],
    needsPhone: false,
  },
  {
    key: 'call-30',
    name: '30-minute call',
    description: 'Time to talk a project through.',
    durationMin: 30,
    mode: 'request',
    confirmNote: 'koH confirms every request, usually the same day.',
    intake: [],
    needsPhone: false,
  },
  {
    key: 'session-60',
    name: '60-minute working session',
    description: 'An hour of building, reviewing, or planning together.',
    durationMin: 60,
    mode: 'request',
    confirmNote: 'koH confirms every request, usually within a day.',
    intake: [{ key: 'topic', label: 'What should we work on?', type: 'textarea', required: false, max: 600 }],
    needsPhone: false,
  },
]

/** A small stable hash (FNV-1a). */
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}
const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** The open slots of one service on one business date (before lead time and bookings). */
export function mockDaySlots(durationMin: number, date: string): TimeSlot[] {
  const hours = HOURS[weekdayOf(date)]
  if (!hours) return []
  const [open, close] = hours.map(minutesOf)
  const slots: TimeSlot[] = []
  for (let start = open; start + durationMin <= close; start += durationMin) {
    const timeId = timeOf(start)
    // About one 15-minute block in eight is "taken", the same for every service and every load;
    // a slot that covers a taken block is not offered.
    let taken = false
    for (let t = start; t < start + durationMin; t += GRID_MIN) if (hash(`${date}T${timeOf(t)}`) % 8 === 0) taken = true
    if (taken) continue
    slots.push({
      date,
      timeId,
      startsAt: zonedTimeToUtc(date, timeId, MOCK_TIMEZONE),
      endsAt: zonedTimeToUtc(date, timeOf(start + durationMin), MOCK_TIMEZONE),
    })
  }
  return slots
}

export function createMockAdapter(options: MockAdapterOptions = {}): BookingAdapter & { readonly isMock: true } {
  const now = options.now ?? Date.now
  const leadMs = (options.leadHours ?? 12) * 3600_000
  const horizonDays = options.horizonDays ?? 30
  const fail = options.fail ?? null
  const services = options.serviceKeys ? MOCK_SERVICES.filter((s) => options.serviceKeys!.includes(s.key)) : [...MOCK_SERVICES]
  const taken = new Set<string>()
  const used = new Set<string>()
  const seenKeys = new Set<string>()
  const results = new Map<string, BookingResult>()
  let calls = 0
  let bookings = 0

  const once = (what: string) => {
    if (used.has(what)) return false
    used.add(what)
    return true
  }

  function wait(signal?: AbortSignal): Promise<void> {
    calls += 1
    const ms = options.delayMs ?? 300 + (hash(`delay${calls}`) % 401)
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError())
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        reject(abortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  const network = () => new BookingError('network', 'Could not reach the booking service. Check your connection and try again.', { retryable: true })

  return {
    id: 'mock',
    isMock: true,
    businessName: 'koh.lol',

    async listServices(signal) {
      await wait(signal)
      if (fail === 'boot' && once('boot')) throw network()
      return services.map((service) => ({ ...service, intake: service.intake.map((field) => ({ ...field })) }))
    },

    async getAvailability(serviceKey, range, signal): Promise<Availability> {
      await wait(signal)
      if (fail === 'availability' && once('availability')) throw network()
      const service = services.find((s) => s.key === serviceKey)
      if (!service) throw new BookingError('unavailable', 'That is not offered any more.', { retryable: false })
      if (diffDays(range.from, range.to) > 30) throw new BookingError('validation', 'Ask for at most 31 days at a time.', { retryable: false })
      const nowMs = now()
      const today = todayIn(MOCK_TIMEZONE, nowMs)
      const last = addDays(today, horizonDays)
      const from = range.from > today ? range.from : today
      const to = range.to < last ? range.to : last
      const slots: TimeSlot[] = []
      for (let date = from; date <= to; date = addDays(date, 1)) {
        for (const slot of mockDaySlots(service.durationMin, date)) {
          if (Date.parse(slot.startsAt) < nowMs + leadMs) continue
          if (taken.has(`${slot.date}T${slot.timeId}`)) continue
          slots.push(slot)
        }
      }
      return { timezone: MOCK_TIMEZONE, from, to: to < from ? from : to, slots }
    },

    async createBooking(request): Promise<BookingResult> {
      await wait()
      // Like Kohsi: the same idempotency key replays the first success.
      const replay = results.get(request.idempotencyKey)
      if (replay) return { ...replay }
      const slotKey = `${request.slot.date}T${request.slot.timeId}`
      if (fail === 'network' && !seenKeys.has(request.idempotencyKey)) {
        seenKeys.add(request.idempotencyKey)
        throw network()
      }
      if (fail === 'rate_limited' && once('rate')) throw new BookingError('rate_limited', 'Too many tries just now. Wait a moment and try again.', { retryable: true })
      if (fail === 'validation' && once('validation')) throw new BookingError('validation', 'Some details need a look.', { retryable: false, fields: { email: 'That email does not look right.' } })
      if (fail === 'already_requested' && !request.another) throw new BookingError('already_requested', 'You already have a request waiting. We sent its link to you again.', { retryable: false })
      if (taken.has(slotKey) || (fail === 'slot_unavailable' && once('slot'))) {
        taken.add(slotKey)
        throw new BookingError('slot_unavailable', 'That time is not open any more. Pick another.', { retryable: false })
      }
      const service = services.find((s) => s.key === request.serviceKey)
      if (!service) throw new BookingError('unavailable', 'That kind of booking is closed right now.', { retryable: false })
      taken.add(slotKey)
      bookings += 1
      const result: BookingResult = {
        id: `mock_${hash(`${request.idempotencyKey}:${bookings}`).toString(36)}`,
        status: service.mode === 'instant' ? 'confirmed' : 'requested',
        serviceKey: service.key,
        startsAt: request.slot.startsAt,
        endsAt: request.slot.endsAt,
        timezone: MOCK_TIMEZONE,
      }
      results.set(request.idempotencyKey, result)
      return { ...result }
    },
  }
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}
