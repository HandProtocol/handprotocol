/**
 * The booking flow as pure data: state, the reducer, and the rules the hook
 * (useBooking.ts) puts effects around. No React, no fetch, no clock reads
 * (the visitor's "today" comes in through the initial state), so all of it
 * runs under `node --test`.
 *
 * Rules worth knowing:
 *  - The step can never sit past the first incomplete step (`clampStep`).
 *  - Whatever depends on availability is revalidated whenever it changes
 *    (another service, a reload): a chosen slot survives only if the same
 *    start is still open; a date only if it still has a slot; a slot never
 *    outlives its date.
 *  - Slots are cached per service by BUSINESS date, with which business dates
 *    have been answered for, so a month is fetched once and only the missing
 *    dates are asked for.
 */
import { BookingError } from './types.ts'
import type { Availability, BookingRequest, BookingResult, BookingState, BookingStep, Customer, Service, TimeSlot } from './types.ts'
import { addDays, addMonths, diffDays, groupSlotsByDay, isDate, isMonth, localDate, monthBounds, monthOf, slotLocalDate, zonedTimeToUtc } from './time.ts'

/* ---------- state ---------- */

export interface ServiceCache {
  /** Business date -> open slots. */
  byDate: Record<string, TimeSlot[]>
  /** Business dates the backend has answered for (an answered date with no slots is closed). */
  loaded: Record<string, true>
  /** The last bookable business date, once an answer stopped short of what was asked. */
  last?: string
}

export interface FlowState extends BookingState {
  /** Visitor-local today, fixed when the flow starts. */
  today: string
  cache: Record<string, ServiceCache>
  /** The availability load the state is waiting for. */
  availabilityRequest: number
  /** The visitor moved the month themselves: no automatic month changes after that. */
  monthPinned: boolean
  monthAutoAdvanced: boolean
  /** A restored step, applied once the restored service's slots are known. */
  pendingStep?: BookingStep
}

export const ALL_STEPS: BookingStep[] = ['service', 'date', 'time', 'details', 'done']
const ONE_SERVICE_STEPS: BookingStep[] = ['date', 'time', 'details', 'done']

const EMPTY_CUSTOMER: Customer = { name: '', email: '' }

export function initialFlowState(options: { displayZone: string; today: string }): FlowState {
  return {
    step: 'service',
    steps: ALL_STEPS,
    boot: 'loading',
    services: [],
    displayZone: options.displayZone,
    businessZone: '',
    month: monthOf(options.today),
    availability: 'idle',
    slotsByDay: {},
    customer: { ...EMPTY_CUSTOMER },
    note: '',
    intake: {},
    submit: 'idle',
    today: options.today,
    cache: {},
    availabilityRequest: 0,
    monthPinned: false,
    monthAutoAdvanced: false,
  }
}

/* ---------- what is saved across a reload ---------- */

export interface SavedFlow {
  v: 1
  serviceKey?: string
  month?: string
  date?: string
  slot?: TimeSlot
  step?: BookingStep
  customer?: Customer
  note?: string
  intake?: Record<string, string | boolean>
}

export const SAVE_KEY = 'kohlol.flow.booking.v1'

/** In-progress selections only; never the result. Null when there is nothing worth keeping. */
export function snapshotOf(state: FlowState): SavedFlow | null {
  if (state.boot !== 'ready' || state.step === 'done' || state.result) return null
  const saved: SavedFlow = { v: 1 }
  if (state.service) saved.serviceKey = state.service.key
  if (state.monthPinned) saved.month = state.month
  if (state.date) saved.date = state.date
  if (state.slot) saved.slot = state.slot
  saved.step = state.step
  if (state.customer.name || state.customer.email || state.customer.phone) saved.customer = state.customer
  if (state.note) saved.note = state.note
  if (Object.keys(state.intake).length > 0) saved.intake = state.intake
  return saved
}

const isString = (value: unknown): value is string => typeof value === 'string'

function isSlot(value: unknown): value is TimeSlot {
  const s = value as TimeSlot | null
  return !!s && isDate(s.date) && isString(s.timeId) && isString(s.startsAt) && isString(s.endsAt) && !Number.isNaN(Date.parse(s.startsAt))
}

/** Reads a saved flow, dropping anything malformed. */
export function parseSaved(raw: string | null): SavedFlow | null {
  if (!raw) return null
  let data: Record<string, unknown>
  try {
    data = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  if (!data || data.v !== 1) return null
  const saved: SavedFlow = { v: 1 }
  if (isString(data.serviceKey)) saved.serviceKey = data.serviceKey
  if (isMonth(data.month)) saved.month = data.month
  if (isDate(data.date)) saved.date = data.date
  if (isSlot(data.slot)) saved.slot = data.slot
  if (isString(data.step) && (ALL_STEPS as string[]).includes(data.step) && data.step !== 'done') saved.step = data.step as BookingStep
  const c = data.customer as Record<string, unknown> | undefined
  if (c && typeof c === 'object') {
    saved.customer = { name: isString(c.name) ? c.name : '', email: isString(c.email) ? c.email : '', ...(isString(c.phone) ? { phone: c.phone } : {}) }
  }
  if (isString(data.note)) saved.note = data.note
  if (data.intake && typeof data.intake === 'object') {
    const intake: Record<string, string | boolean> = {}
    for (const [key, value] of Object.entries(data.intake as Record<string, unknown>)) if (isString(value) || typeof value === 'boolean') intake[key] = value
    saved.intake = intake
  }
  return saved
}

/* ---------- availability bookkeeping ---------- */

/** Business dates a visitor date can draw slots from: the same date, and one either side when the zones differ. */
function padDays(state: FlowState): number {
  return state.businessZone && state.businessZone === state.displayZone ? 0 : 1
}

/** Earliest business date worth asking about: a business "today" is at most one day behind the visitor's. */
const floorOf = (state: FlowState) => addDays(state.today, -1)

/** True when every business date that could hold slots for this visitor date has been answered for. */
export function dayKnown(state: FlowState, visitorDate: string): boolean {
  const cache = state.service ? state.cache[state.service.key] : undefined
  const pad = padDays(state)
  for (let i = -pad; i <= pad; i++) {
    const businessDate = addDays(visitorDate, i)
    if (businessDate < floorOf(state)) continue
    if (cache?.last && businessDate > cache.last) continue
    if (!cache?.loaded[businessDate]) return false
  }
  return true
}

export const MAX_RANGE_DAYS = 31

/** Business-date ranges still to fetch for the month on show (each at most 31 days). */
export function plannedRanges(state: FlowState): Array<{ from: string; to: string }> {
  if (!state.service) return []
  const cache = state.cache[state.service.key]
  const bounds = monthBounds(state.month)
  const pad = padDays(state)
  let start = addDays(bounds.from, -pad)
  let end = addDays(bounds.to, pad)
  if (start < floorOf(state)) start = floorOf(state)
  if (cache?.last && end > cache.last) end = cache.last
  const ranges: Array<{ from: string; to: string }> = []
  let run: { from: string; to: string } | null = null
  for (let date = start; date <= end; date = addDays(date, 1)) {
    if (cache?.loaded[date]) {
      run = null
      continue
    }
    if (run && diffDays(run.from, date) < MAX_RANGE_DAYS) run.to = date
    else {
      run = { from: date, to: date }
      ranges.push(run)
    }
  }
  return ranges
}

function slotsOf(cache: ServiceCache | undefined): TimeSlot[] {
  if (!cache) return []
  return Object.values(cache.byDate).flat()
}

/** Store an answer: every date asked for is now known, open or not. */
export function storeAvailability(cache: ServiceCache | undefined, range: { from: string; to: string }, answer: Availability): ServiceCache {
  const next: ServiceCache = { byDate: { ...(cache?.byDate ?? {}) }, loaded: { ...(cache?.loaded ?? {}) }, ...(cache?.last ? { last: cache.last } : {}) }
  for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
    next.loaded[date] = true
    delete next.byDate[date]
  }
  for (const slot of answer.slots) (next.byDate[slot.date] ??= []).push(slot)
  if (answer.to < range.to && (!next.last || answer.to < next.last)) next.last = answer.to
  return next
}

/* ---------- steps ---------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Problems with the details, by form field name ('name', 'email', 'phone', 'note', 'intake.<key>'). */
export function validateDetails(service: Service | undefined, customer: Customer, intake: Record<string, string | boolean>, note = ''): Record<string, string> {
  const problems: Record<string, string> = {}
  const name = customer.name.trim()
  if (!name) problems.name = 'Add your name.'
  else if (name.length > 200) problems.name = 'That name is too long.'
  const email = customer.email.trim()
  if (!email) problems.email = 'Add your email.'
  else if (!EMAIL_RE.test(email) || email.length > 320) problems.email = 'That email does not look right.'
  const phone = (customer.phone ?? '').trim()
  if (service?.needsPhone && !phone) problems.phone = 'Add a phone number.'
  else if (phone && (phone.replace(/\D/g, '').length < 7 || phone.length > 40)) problems.phone = 'That phone number does not look right.'
  for (const field of service?.intake ?? []) {
    const value = intake[field.key]
    const empty = value === undefined || value === false || (typeof value === 'string' && value.trim() === '')
    if (field.required && empty) problems[`intake.${field.key}`] = 'This one is needed.'
    else if (typeof value === 'string' && field.max && value.trim().length > field.max) problems[`intake.${field.key}`] = 'That is too long.'
  }
  if (note.trim().length > 4000) problems.note = 'That note is too long.'
  return problems
}

export function stepComplete(state: FlowState, step: BookingStep): boolean {
  switch (step) {
    case 'service':
      return !!state.service
    case 'date':
      return !!state.service && !!state.date && (state.slotsByDay[state.date]?.length ?? 0) > 0
    case 'time': {
      const { slot, date } = state
      if (!slot || !date || slotLocalDate(slot, state.displayZone) !== date) return false
      return (state.slotsByDay[date] ?? []).some((open) => open.startsAt === slot.startsAt && open.timeId === slot.timeId && open.date === slot.date)
    }
    case 'details':
      return Object.keys(validateDetails(state.service, state.customer, state.intake, state.note)).length === 0
    case 'done':
      return !!state.result
  }
}

/** True when the step on show has what it needs to go forward with next(). */
export function canContinue(state: FlowState): boolean {
  if (state.boot !== 'ready' || state.step === 'done' || state.step === 'details') return false
  return stepComplete(state, state.step)
}

/** The furthest step the state may stand on: the first incomplete one. */
export function furthestStep(state: FlowState): BookingStep {
  if (state.result) return 'done'
  for (const step of state.steps) if (step !== 'done' && !stepComplete(state, step)) return step
  return 'details'
}

export function clampStep(state: FlowState, wanted: BookingStep = state.step): BookingStep {
  const steps = state.steps
  const limit = steps.indexOf(furthestStep(state))
  const index = steps.indexOf(wanted)
  if (index < 0) return steps[0]
  return steps[Math.min(index, limit)]
}

/* ---------- derived state and revalidation ---------- */

/** True when every business date from a to b (inclusive) has been answered for. */
function loadedBetween(cache: ServiceCache, a: string, b: string): boolean {
  for (let date = a; date <= b; date = addDays(date, 1)) if (!cache.loaded[date]) return false
  return true
}

/**
 * The first and last visitor-local dates that can be booked, as far as the backend has said.
 * First: the earliest open slot, once everything from the start up to it is known; else today.
 * Last: once the backend's horizon is known, the latest open slot when everything after it up
 * to the horizon is known, else the last visitor date the horizon's business day reaches.
 */
export function bookableBounds(state: FlowState): { firstDate?: string; lastDate?: string } {
  const cache = state.service ? state.cache[state.service.key] : undefined
  if (!cache) return {}
  const slots = slotsOf(cache).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const earliest = slots[0]
  const latest = slots[slots.length - 1]
  let firstDate = state.today
  if (earliest && loadedBetween(cache, floorOf(state), earliest.date)) {
    const day = slotLocalDate(earliest, state.displayZone)
    if (day > firstDate) firstDate = day
  }
  let lastDate: string | undefined
  if (cache.last) {
    if (latest && latest.date <= cache.last && loadedBetween(cache, latest.date, cache.last)) lastDate = slotLocalDate(latest, state.displayZone)
    else if (state.businessZone) lastDate = localDate(Date.parse(zonedTimeToUtc(addDays(cache.last, 1), '00:00', state.businessZone)) - 1, state.displayZone)
    else lastDate = addDays(cache.last, 1)
    if (lastDate < firstDate) lastDate = firstDate
  }
  return { firstDate, ...(lastDate ? { lastDate } : {}) }
}

/** Recompute slotsByDay from the cache, then drop what no longer holds. */
export function revalidate(state: FlowState): FlowState {
  const cache = state.service ? state.cache[state.service.key] : undefined
  const slotsByDay = groupSlotsByDay(slotsOf(cache), state.displayZone)
  let next: FlowState = { ...state, slotsByDay }
  let { date, slot } = next
  if (slot) {
    const slotDay = slotLocalDate(slot, next.displayZone)
    if (dayKnown(next, slotDay)) {
      // The same start under the (possibly new) service, or nothing.
      const held = slot
      slot = (slotsByDay[slotDay] ?? []).find((open) => open.startsAt === held.startsAt)
    }
    if (slot && date !== slotDay) slot = undefined
  }
  if (date && dayKnown(next, date) && !(slotsByDay[date]?.length)) date = undefined
  if (!date) slot = undefined
  next = { ...next, date, slot }
  if (!date) delete next.date
  if (!slot) delete next.slot
  delete next.firstDate
  delete next.lastDate
  next = { ...next, ...bookableBounds(next) }
  if (next.boot === 'ready') next.step = clampStep(next)
  return next
}

/* ---------- actions ---------- */

export type FlowAction =
  | { type: 'boot/start' }
  | { type: 'boot/ok'; services: Service[]; saved?: SavedFlow | null }
  | { type: 'boot/failed'; message: string }
  | { type: 'service'; key: string }
  | { type: 'month'; month: string }
  | { type: 'date'; date: string }
  | { type: 'slot'; slot: TimeSlot }
  | { type: 'customer'; patch: Partial<Customer> }
  | { type: 'note'; note: string }
  | { type: 'intake'; key: string; value: string | boolean }
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'goto'; step: BookingStep }
  | { type: 'availability/start'; id: number }
  | { type: 'availability/loaded'; serviceKey: string; range: { from: string; to: string }; answer: Availability }
  | { type: 'availability/done'; id: number; error?: string }
  | { type: 'submit/start' }
  | { type: 'submit/ok'; result: BookingResult }
  | { type: 'submit/failed'; error: BookingError }
  | { type: 'submit/slot-gone'; error: BookingError; slot: TimeSlot; serviceKey: string }
  | { type: 'reset' }

const stepIndex = (state: FlowState, step: BookingStep) => state.steps.indexOf(step)

/** A validation error with one field taken out (the visitor just edited it). */
function withoutField(error: BookingError | undefined, field: string): BookingError | undefined {
  if (!error || error.code !== 'validation' || !(field in error.fields)) return error
  const fields = { ...error.fields }
  delete fields[field]
  if (Object.keys(fields).length === 0) return undefined
  return new BookingError('validation', error.message, { retryable: error.retryable, fields })
}

function clearSubmitError(state: FlowState): FlowState {
  if (state.submit === 'sending') return state
  const next = { ...state, submit: 'idle' as const }
  delete next.submitError
  return next
}

function selectService(state: FlowState, key: string): FlowState {
  const service = state.services.find((s) => s.key === key)
  if (!service) return state
  let next: FlowState = { ...clearSubmitError(state), service }
  // Answers to the old service's own questions do not carry over.
  const intake: Record<string, string | boolean> = {}
  for (const field of service.intake) if (field.key in next.intake) intake[field.key] = next.intake[field.key]
  next.intake = intake
  if (!next.date && !next.monthPinned) next = { ...next, month: monthOf(next.today), monthAutoAdvanced: false }
  next.availability = plannedRanges(next).length > 0 ? 'idle' : 'ready'
  delete next.availabilityError
  return revalidate(next)
}

export function bookingReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case 'boot/start': {
      const next: FlowState = { ...state, boot: 'loading' }
      delete next.bootError
      return next
    }

    case 'boot/failed':
      return { ...state, boot: 'failed', bootError: action.message }

    case 'boot/ok': {
      const services = action.services
      if (services.length === 0) return { ...state, boot: 'failed', bootError: 'Nothing is open for booking right now.' }
      const steps = services.length === 1 ? ONE_SERVICE_STEPS : ALL_STEPS
      let next: FlowState = { ...state, boot: 'ready', services, steps, step: steps[0] }
      delete next.bootError
      const saved = action.saved
      if (saved) {
        if (saved.customer) next.customer = { ...saved.customer }
        if (saved.note) next.note = saved.note
        if (saved.intake) next.intake = { ...saved.intake }
      }
      const savedService = saved?.serviceKey ? services.find((s) => s.key === saved.serviceKey) : undefined
      if (savedService && saved) {
        if (saved.date && saved.date >= state.today) {
          next.date = saved.date
          next.month = monthOf(saved.date)
          if (saved.slot && slotLocalDate(saved.slot, next.displayZone) === saved.date && Date.parse(saved.slot.startsAt) > 0) next.slot = saved.slot
        } else if (saved.month && saved.month >= monthOf(state.today)) {
          next.month = saved.month
          next.monthPinned = true
        }
        if (saved.step && steps.includes(saved.step)) next.pendingStep = saved.step
        next = selectService(next, savedService.key)
      } else if (services.length === 1) {
        next = selectService(next, services[0].key)
      }
      return next
    }

    case 'service': {
      if (state.boot !== 'ready' || state.step === 'done') return state
      if (state.service?.key === action.key) return state
      return selectService({ ...state, pendingStep: undefined }, action.key)
    }

    case 'month': {
      if (!isMonth(action.month) || action.month < monthOf(state.today)) return state
      return { ...state, month: action.month, monthPinned: true }
    }

    case 'date': {
      if (state.step === 'done' || !isDate(action.date)) return state
      const next: FlowState = clearSubmitError({ ...state, date: action.date, month: monthOf(action.date) })
      if (next.slot && slotLocalDate(next.slot, next.displayZone) !== action.date) delete next.slot
      return next
    }

    case 'slot': {
      if (state.step === 'done') return state
      const day = slotLocalDate(action.slot, state.displayZone)
      return clearSubmitError({ ...state, slot: action.slot, date: day, month: monthOf(day) })
    }

    case 'customer': {
      let submitError = state.submitError
      for (const field of Object.keys(action.patch)) submitError = withoutField(submitError, field)
      const next: FlowState = { ...state, customer: { ...state.customer, ...action.patch }, submitError }
      if (!submitError) delete next.submitError
      return next
    }

    case 'note': {
      const next: FlowState = { ...state, note: action.note, submitError: withoutField(state.submitError, 'note') }
      if (!next.submitError) delete next.submitError
      return next
    }

    case 'intake': {
      const next: FlowState = { ...state, intake: { ...state.intake, [action.key]: action.value }, submitError: withoutField(state.submitError, `intake.${action.key}`) }
      if (!next.submitError) delete next.submitError
      return next
    }

    case 'next': {
      if (!canContinue(state)) return state
      return { ...state, step: state.steps[stepIndex(state, state.step) + 1] }
    }

    case 'back': {
      const index = stepIndex(state, state.step)
      if (state.step === 'done' || index <= 0 || state.submit === 'sending') return state
      return { ...state, step: state.steps[index - 1] }
    }

    case 'goto': {
      const target = stepIndex(state, action.step)
      if (state.step === 'done' || state.submit === 'sending' || target < 0 || target >= stepIndex(state, state.step)) return state
      return { ...state, step: action.step }
    }

    case 'availability/start':
      return { ...state, availability: 'loading', availabilityRequest: action.id, availabilityError: undefined }

    case 'availability/loaded': {
      const cache = { ...state.cache, [action.serviceKey]: storeAvailability(state.cache[action.serviceKey], action.range, action.answer) }
      const next: FlowState = { ...state, cache, businessZone: action.answer.timezone || state.businessZone }
      if (action.serviceKey !== state.service?.key) return next
      return revalidate(next)
    }

    case 'availability/done': {
      if (action.id !== state.availabilityRequest) return state
      if (action.error) return { ...state, availability: 'failed', availabilityError: action.error }
      let next: FlowState = { ...state, availability: 'ready' }
      delete next.availabilityError
      // Nothing open this month (late in the month, say): show the next one, once, unless the visitor chose the month.
      const bounds = monthBounds(next.month)
      const anyThisMonth = Object.keys(next.slotsByDay).some((day) => day >= bounds.from && day <= bounds.to)
      if (!anyThisMonth && !next.monthPinned && !next.monthAutoAdvanced && !next.date) {
        const cache = next.service ? next.cache[next.service.key] : undefined
        const following = addMonths(next.month, 1)
        if (!cache?.last || cache.last >= `${following}-01`) next = { ...next, month: following, monthAutoAdvanced: true, availability: 'idle' }
      }
      if (next.pendingStep) {
        const wanted = next.pendingStep
        next = { ...next, step: clampStep(next, wanted) }
        delete next.pendingStep
      }
      return next
    }

    case 'submit/start': {
      const next: FlowState = { ...state, submit: 'sending' }
      delete next.submitError
      return next
    }

    case 'submit/ok': {
      const next: FlowState = { ...state, submit: 'idle', result: action.result, step: 'done' }
      delete next.submitError
      delete next.pendingStep
      return next
    }

    case 'submit/failed':
      return { ...state, submit: 'failed', submitError: action.error }

    case 'submit/slot-gone': {
      // Take the dead slot out now, and forget the date was answered so it is fetched again.
      const old = state.cache[action.serviceKey]
      let cache = state.cache
      if (old) {
        const byDate = { ...old.byDate, [action.slot.date]: (old.byDate[action.slot.date] ?? []).filter((s) => s.timeId !== action.slot.timeId) }
        const loaded = { ...old.loaded }
        delete loaded[action.slot.date]
        cache = { ...state.cache, [action.serviceKey]: { ...old, byDate, loaded } }
      }
      const next: FlowState = { ...state, cache, submit: 'failed', submitError: action.error, step: 'time', availability: 'idle' }
      delete next.slot
      const revalidated = revalidate(next)
      return { ...revalidated, step: clampStep(revalidated, 'time') }
    }

    case 'reset': {
      // Back to the start of a fresh booking. The visitor's own name and contact stay; the
      // slot cache is dropped so a time just taken is not offered again.
      const fresh = initialFlowState({ displayZone: state.displayZone, today: state.today })
      const next: FlowState = {
        ...fresh,
        boot: state.boot,
        services: state.services,
        steps: state.steps,
        step: state.steps[0],
        businessZone: state.businessZone,
        customer: { ...state.customer },
      }
      if (state.bootError) next.bootError = state.bootError
      if (state.services.length === 1) return selectService(next, state.services[0].key)
      return next
    }
  }
}

/* ---------- sending ---------- */

/** The request for the current state, minus the idempotency key. Null when something is missing. */
export function requestOf(state: FlowState, another = false): Omit<BookingRequest, 'idempotencyKey'> | null {
  if (!state.service || !state.slot) return null
  const customer: Customer = { name: state.customer.name.trim(), email: state.customer.email.trim() }
  const phone = state.customer.phone?.trim()
  if (phone) customer.phone = phone
  const intake: Record<string, string | boolean> = {}
  for (const field of state.service.intake) {
    const value = state.intake[field.key]
    if (value === true || (typeof value === 'string' && value.trim() !== '')) intake[field.key] = typeof value === 'string' ? value.trim() : value
  }
  return {
    serviceKey: state.service.key,
    slot: state.slot,
    customer,
    ...(state.note.trim() ? { note: state.note.trim() } : {}),
    ...(Object.keys(intake).length > 0 ? { intake } : {}),
    ...(another ? { another: true } : {}),
  }
}

/** A stable fingerprint of what would be sent. */
export function signatureOf(request: Omit<BookingRequest, 'idempotencyKey'>): string {
  const intake = request.intake ? Object.keys(request.intake).sort().map((key) => [key, request.intake![key]]) : []
  return JSON.stringify([request.serviceKey, request.slot.date, request.slot.timeId, request.customer.name, request.customer.email, request.customer.phone ?? '', request.note ?? '', intake, !!request.another])
}

export interface Attempt {
  signature: string
  key: string
}

/** The same payload again reuses its key (a retry); anything changed is a new attempt with a new key. */
export function nextAttempt(previous: Attempt | null, signature: string, mint: () => string): Attempt {
  if (previous && previous.signature === signature) return previous
  return { signature, key: mint() }
}

/** A random idempotency key. */
export function mintKey(): string {
  const source = globalThis.crypto
  if (typeof source?.randomUUID === 'function') return source.randomUUID()
  if (typeof source?.getRandomValues === 'function') {
    const bytes = source.getRandomValues(new Uint8Array(16))
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  }
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`
}

/** Anything thrown, as a BookingError a visitor can read. */
export function asBookingError(error: unknown): BookingError {
  if (error instanceof BookingError) return error
  return new BookingError('unknown', 'Something went wrong. Please try again.', { retryable: true })
}

export function isAbort(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError'
}
