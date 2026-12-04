/**
 * The Kohsi adapter: koh.lol is a tenant of Kohsi (HAND's booking service).
 * API reference: kohsi/docs/api/v1.md. Only three routes are used, all with
 * the tenant's publishable key (public by design):
 *   GET  /v1/services
 *   GET  /v1/services/:key/slots?from&to   (at most 31 days)
 *   POST /v1/bookings                      (Idempotency-Key required)
 * Every answer is { ok, data, meta } or { ok: false, error: { code, message, details } }.
 * Every failure leaves here as a BookingError a visitor can read.
 */
import { BookingError } from './types.ts'
import type { Availability, BookingAdapter, BookingRequest, BookingResult, IntakeField, Service, TimeSlot } from './types.ts'

export interface KohsiAdapterOptions {
  /** Kohsi's address, e.g. https://kohsi.net */
  api: string
  /** The publishable key (kohsi_pk_...). */
  key: string
  fetch?: typeof fetch
  /** Per request. Default 10 s. */
  timeoutMs?: number
  /** "en" or "es": the language Kohsi writes to the customer in. Default "en". */
  lang?: 'en' | 'es'
}

export const KOHSI_BUSINESS_NAME = 'koh.lol'
const DEFAULT_TIMEOUT_MS = 10_000

/* ---------- the wire ---------- */

interface WireIntakeField {
  key: string
  label: string
  type?: string
  required?: boolean
  max?: number
  options?: Array<{ value: string; label?: string } | string>
}

interface WireService {
  key: string
  name: string
  description?: string
  mode?: string
  durationMin?: number
  locationKind?: string
  intake?: WireIntakeField[]
  priceText?: string
  deposit?: { amountText?: string }
  copy?: { confirmWithin?: string; whatToExpect?: string }
  /** Present only when the business has texts on; not a phone requirement. */
  sms?: unknown
  /** Not in the public shape today; honoured if Kohsi ever sends it. */
  requiresPhone?: boolean
}

interface WireTime {
  id: string
  kind?: string
  label?: string | null
  startsAt: string
  endsAt: string
}

interface WireSlots {
  timezone: string
  today?: string
  last?: string
  days?: Array<{ date: string; times?: WireTime[] }>
}

interface WireBooking {
  booking: {
    id: string
    status: string
    serviceKey: string
    startsAt: string
    endsAt: string
    timezone: string
  }
  manageToken?: string
}

interface WireDetail {
  field?: string
  code?: string
  message?: string
}

/* ---------- mapping ---------- */

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

function mapIntakeType(type: string | undefined): IntakeField['type'] {
  switch (type) {
    case 'textarea':
    case 'select':
    case 'tel':
    case 'email':
    case 'number':
      return type
    case 'checkbox':
      return 'boolean'
    case 'multi':
      // The contract has no multi-pick; the UI offers it as one pick.
      return 'select'
    default:
      return 'text'
  }
}

export function mapIntakeField(field: WireIntakeField): IntakeField {
  const options = (field.options ?? [])
    .map((option) => (typeof option === 'string' ? { value: option, label: option } : { value: option.value, label: text(option.label) ?? option.value }))
    .filter((option) => typeof option.value === 'string' && option.value !== '')
  return {
    key: field.key,
    label: field.label,
    type: mapIntakeType(field.type),
    required: field.required === true,
    ...(typeof field.max === 'number' ? { max: field.max } : {}),
    ...(options.length > 0 ? { options } : {}),
  }
}

export function mapService(wire: WireService): Service {
  const intake = (wire.intake ?? []).map(mapIntakeField)
  // Kohsi asks for "an email or a phone"; this flow always takes an email, so a phone is
  // needed only when the service itself asks for one (a required tel field, or a flag).
  const needsPhone = wire.requiresPhone === true || intake.some((field) => field.type === 'tel' && field.required)
  const priceText = text(wire.priceText)
  const depositText = text(wire.deposit?.amountText)
  const confirmNote = text(wire.copy?.confirmWithin)
  return {
    key: wire.key,
    name: wire.name,
    description: wire.description ?? '',
    durationMin: wire.durationMin ?? 0,
    mode: wire.mode === 'instant' ? 'instant' : 'request',
    ...(priceText ? { priceText } : {}),
    ...(depositText ? { depositText } : {}),
    ...(confirmNote ? { confirmNote } : {}),
    intake,
    needsPhone,
  }
}

export function mapSlots(wire: WireSlots, range: { from: string; to: string }): Availability {
  const slots: TimeSlot[] = []
  for (const day of wire.days ?? []) {
    for (const time of day.times ?? []) {
      const label = text(time.label)
      slots.push({ date: day.date, timeId: time.id, startsAt: time.startsAt, endsAt: time.endsAt, ...(label ? { label } : {}) })
    }
  }
  slots.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const from = wire.today && wire.today > range.from ? wire.today : range.from
  const to = wire.last && wire.last < range.to ? wire.last : range.to
  return { timezone: wire.timezone, from, to, slots }
}

export function mapResult(wire: WireBooking, api: string): BookingResult {
  const b = wire.booking
  return {
    id: b.id,
    // Only the backend's own "confirmed" is confirmed; anything else is still a request.
    status: b.status === 'confirmed' ? 'confirmed' : 'requested',
    serviceKey: b.serviceKey,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    timezone: b.timezone,
    ...(wire.manageToken ? { manageUrl: `${api}/manage/${encodeURIComponent(wire.manageToken)}` } : {}),
  }
}

/** The POST body. Never carries the honeypot (`website`). */
export function bookingBody(request: BookingRequest, lang: 'en' | 'es' = 'en'): Record<string, unknown> {
  const customer: Record<string, string> = { name: request.customer.name.trim(), lang }
  const email = request.customer.email.trim()
  if (email) customer.email = email
  const phone = request.customer.phone?.trim()
  if (phone) customer.phone = phone
  const body: Record<string, unknown> = { serviceKey: request.serviceKey, date: request.slot.date, timeId: request.slot.timeId, customer }
  const intake: Record<string, string | boolean> = {}
  for (const [key, value] of Object.entries(request.intake ?? {})) {
    if (value === true) intake[key] = true
    else if (typeof value === 'string' && value.trim() !== '') intake[key] = value.trim()
  }
  if (Object.keys(intake).length > 0) body.intake = intake
  const note = request.note?.trim()
  if (note) body.note = note
  if (request.another) body.another = true
  return body
}

/* ---------- errors ---------- */

const FIELD_MESSAGES: Record<string, string> = {
  name: 'Add your name.',
  email: 'That email does not look right.',
  phone: 'That phone number does not look right.',
  note: 'That note is too long.',
}

/** A Kohsi detail path, as the form names it: customer.email -> email, intake.topic -> intake.topic. */
export function fieldName(path: string): string {
  if (path.startsWith('customer.')) return path.slice('customer.'.length)
  return path
}

function fieldsFrom(details: unknown): Record<string, string> {
  const fields: Record<string, string> = {}
  if (!Array.isArray(details)) return fields
  for (const detail of details as WireDetail[]) {
    if (!detail || typeof detail.field !== 'string') continue
    const name = fieldName(detail.field)
    if (fields[name]) continue
    if (FIELD_MESSAGES[name]) fields[name] = detail.code === 'required' && name === 'email' ? 'Add your email.' : FIELD_MESSAGES[name]
    else if (detail.code === 'required') fields[name] = 'This one is needed.'
    else if (detail.code === 'too_long') fields[name] = 'That is too long.'
    else fields[name] = 'Check this one.'
  }
  return fields
}

const SLOT_GONE = new Set(['slot_unavailable', 'past', 'too_soon', 'too_late', 'too_early'])

export function errorFromApi(status: number, code: string, details: unknown, retryAfterSeconds: number | null): BookingError {
  if (SLOT_GONE.has(code)) return new BookingError('slot_unavailable', 'That time is not open any more. Pick another.', { retryable: false })
  switch (code) {
    case 'already_requested':
      return new BookingError('already_requested', 'You already have a request waiting. We sent its link to you again.', { retryable: false })
    case 'rate_limited': {
      const short = retryAfterSeconds === null || retryAfterSeconds <= 120
      return new BookingError('rate_limited', short ? 'Too many tries just now. Wait a moment and try again.' : 'That is all we can take for now. Please try again later.', { retryable: short })
    }
    case 'validation_failed': {
      const fields = fieldsFrom(details)
      const onlyHidden = Object.keys(fields).every((name) => !['name', 'email', 'phone', 'note'].includes(name) && !name.startsWith('intake.'))
      if (Object.keys(fields).length > 0 && onlyHidden) {
        // A field the visitor cannot see (date, timeId, ...) was refused: treat the time as gone.
        return new BookingError('slot_unavailable', 'That time is not open any more. Pick another.', { retryable: false })
      }
      return new BookingError('validation', 'Some details need a look.', { retryable: false, fields })
    }
    case 'service_inactive':
      return new BookingError('unavailable', 'That kind of booking is closed right now.', { retryable: false })
    case 'idempotency_in_progress':
      return new BookingError('unavailable', 'Your request is still on its way. Try again in a moment.', { retryable: true })
    case 'unauthorized':
    case 'forbidden':
      return new BookingError('unavailable', 'Booking is not open right now. Please try again later.', { retryable: false })
    case 'not_found':
      return new BookingError('unavailable', 'That is not offered any more.', { retryable: false })
  }
  if (status >= 500 || status === 0) return new BookingError('unavailable', 'The booking service is having trouble. Try again in a moment.', { retryable: true })
  return new BookingError('unknown', 'Something went wrong. Please try again.', { retryable: status === 409 })
}

const networkError = () => new BookingError('network', 'Could not reach the booking service. Check your connection and try again.', { retryable: true })
const timeoutError = () => new BookingError('network', 'The booking service took too long to answer. Try again.', { retryable: true })

function retryAfterOf(value: string | null): number | null {
  if (!value) return null
  if (/^\d+$/.test(value.trim())) return Number(value.trim())
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : Math.max(0, Math.round((at - Date.now()) / 1000))
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

/* ---------- the adapter ---------- */

export function createKohsiAdapter(options: KohsiAdapterOptions): BookingAdapter {
  const api = options.api.replace(/\/+$/, '')
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init))
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const lang = options.lang ?? 'en'

  async function call<T>(method: 'GET' | 'POST', path: string, init: { body?: unknown; idempotencyKey?: string; signal?: AbortSignal } = {}): Promise<T> {
    if (init.signal?.aborted) throw abortError()
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onAbort = () => controller.abort()
    init.signal?.addEventListener('abort', onAbort, { once: true })
    const headers: Record<string, string> = { Authorization: `Bearer ${options.key}`, Accept: 'application/json' }
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    if (init.idempotencyKey) headers['Idempotency-Key'] = init.idempotencyKey
    try {
      let response: Response
      try {
        response = await doFetch(`${api}${path}`, {
          method,
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: controller.signal,
          credentials: 'omit',
        })
      } catch (error) {
        if (init.signal?.aborted) throw abortError()
        if (timedOut) throw timeoutError()
        if (error instanceof BookingError) throw error
        throw networkError()
      }
      let json: unknown
      try {
        json = await response.json()
      } catch {
        if (init.signal?.aborted) throw abortError()
        if (timedOut) throw timeoutError()
        throw errorFromApi(response.status >= 400 ? response.status : 0, '', null, null)
      }
      const envelope = json as { ok?: boolean; data?: unknown; error?: { code?: string; details?: unknown } } | null
      if (envelope && envelope.ok === true && response.ok) return envelope.data as T
      const code = envelope && envelope.ok === false ? String(envelope.error?.code ?? '') : ''
      throw errorFromApi(response.status, code, envelope?.error?.details, retryAfterOf(response.headers.get('Retry-After')))
    } finally {
      clearTimeout(timer)
      init.signal?.removeEventListener('abort', onAbort)
    }
  }

  return {
    id: 'kohsi',
    isMock: false,
    businessName: KOHSI_BUSINESS_NAME,

    async listServices(signal) {
      const data = await call<WireService[]>('GET', '/v1/services', { signal })
      if (!Array.isArray(data)) throw errorFromApi(0, '', null, null)
      return data.map(mapService)
    },

    async getAvailability(serviceKey, range, signal) {
      const query = new URLSearchParams({ from: range.from, to: range.to })
      const data = await call<WireSlots>('GET', `/v1/services/${encodeURIComponent(serviceKey)}/slots?${query}`, { signal })
      if (!data || typeof data.timezone !== 'string') throw errorFromApi(0, '', null, null)
      return mapSlots(data, range)
    },

    async createBooking(request) {
      const data = await call<WireBooking>('POST', '/v1/bookings', { body: bookingBody(request, lang), idempotencyKey: request.idempotencyKey })
      if (!data || !data.booking) throw errorFromApi(0, '', null, null)
      return mapResult(data, api)
    },
  }
}
