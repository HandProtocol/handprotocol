/**
 * The booking contract. The cinematic layer never imports an adapter; the
 * adapters never import anything cinematic. Swap `mock` for `kohsi` (or a
 * future backend) without touching a component.
 */

export interface IntakeField {
  key: string
  label: string
  type: 'text' | 'textarea' | 'select' | 'boolean' | 'tel' | 'email' | 'number'
  required: boolean
  max?: number
  options?: { value: string; label: string }[]
}

export interface Service {
  key: string
  name: string
  description: string
  durationMin: number
  /** request: the owner confirms each one. instant: confirmed at once. */
  mode: 'request' | 'instant'
  /** The price in the owner's own words, when there is one. */
  priceText?: string
  depositText?: string
  /** The owner's line on how soon they answer, e.g. "koH confirms every request, usually the same day." */
  confirmNote?: string
  intake: IntakeField[]
  /** True when this service needs a phone number. */
  needsPhone: boolean
}

export interface TimeSlot {
  /** The business-local date this slot belongs to, YYYY-MM-DD. Sent back on booking. */
  date: string
  /** The backend's id for this time on that date. Sent back on booking. */
  timeId: string
  /** UTC ISO 8601. */
  startsAt: string
  endsAt: string
  label?: string
}

export interface Availability {
  /** The business's IANA zone. */
  timezone: string
  /** First and last bookable business-local dates the backend reported for this window. */
  from: string
  to: string
  /** Every open slot in the window, sorted by startsAt. */
  slots: TimeSlot[]
}

export interface Customer {
  name: string
  email: string
  phone?: string
}

export interface BookingRequest {
  serviceKey: string
  slot: TimeSlot
  customer: Customer
  note?: string
  intake?: Record<string, string | boolean>
  /** One per attempt-to-book; a retry of the same attempt reuses it. */
  idempotencyKey: string
  /** The visitor chose to send it although they already have a request ahead. */
  another?: boolean
}

export interface BookingResult {
  id: string
  /** What the backend said. `requested` is NOT confirmed: the owner still has to say yes. */
  status: 'requested' | 'confirmed'
  serviceKey: string
  startsAt: string
  endsAt: string
  timezone: string
  /** Where the visitor can change or cancel, when the backend offers it. */
  manageUrl?: string
}

export type BookingErrorCode =
  | 'slot_unavailable'
  | 'already_requested'
  | 'rate_limited'
  | 'validation'
  | 'network'
  | 'unavailable'
  | 'unknown'

export class BookingError extends Error {
  code: BookingErrorCode
  /** True when sending the same thing again may work. */
  retryable: boolean
  /** Per-field problems, by form field name. */
  fields: Record<string, string>
  constructor(code: BookingErrorCode, message: string, options: { retryable?: boolean; fields?: Record<string, string> } = {}) {
    super(message)
    this.name = 'BookingError'
    this.code = code
    this.retryable = options.retryable ?? (code === 'network' || code === 'unavailable' || code === 'rate_limited')
    this.fields = options.fields ?? {}
  }
}

export interface BookingAdapter {
  id: 'kohsi' | 'mock'
  /** True for the development stand-in. The interface must say so on screen. */
  isMock: boolean
  businessName: string
  listServices(signal?: AbortSignal): Promise<Service[]>
  /** Open slots for a service between two business-local dates, inclusive. At most 31 days. */
  getAvailability(serviceKey: string, range: { from: string; to: string }, signal?: AbortSignal): Promise<Availability>
  createBooking(request: BookingRequest): Promise<BookingResult>
}

/* ---------- BookingEngine state (useBooking) ---------- */

export type BookingStep = 'service' | 'date' | 'time' | 'details' | 'done'

export interface BookingState {
  step: BookingStep
  /** The steps this visit actually has (service is dropped when there is only one). */
  steps: BookingStep[]
  boot: 'loading' | 'ready' | 'failed'
  bootError?: string
  services: Service[]
  service?: Service
  /** The zone times are shown in: the visitor's own. */
  displayZone: string
  businessZone: string
  /** Visitor-local month on show, YYYY-MM. */
  month: string
  /**
   * First and last visitor-local dates that can be booked for the chosen service, as far as the
   * backend has said so far. Undefined until known. For disabling the calendar's month arrows.
   */
  firstDate?: string
  lastDate?: string
  availability: 'idle' | 'loading' | 'ready' | 'failed'
  availabilityError?: string
  /** Open slots known so far, keyed by visitor-local date YYYY-MM-DD. */
  slotsByDay: Record<string, TimeSlot[]>
  /** Visitor-local date. */
  date?: string
  slot?: TimeSlot
  customer: Customer
  note: string
  intake: Record<string, string | boolean>
  submit: 'idle' | 'sending' | 'failed'
  submitError?: BookingError
  result?: BookingResult
}

export interface BookingActions {
  retryBoot(): void
  selectService(key: string): void
  showMonth(month: string): void
  /** Load the open times again after `availability === 'failed'`. */
  retryAvailability(): void
  selectDate(date: string): void
  selectSlot(slot: TimeSlot): void
  setCustomer(patch: Partial<Customer>): void
  setNote(note: string): void
  setIntake(key: string, value: string | boolean): void
  /** Forward one step if the current one is complete. Returns false when it is not. */
  next(): boolean
  back(): void
  /** Jump to an earlier, already completed step. */
  goToStep(step: BookingStep): void
  /** Send the booking. Resolves true only when the backend accepted it. */
  submit(options?: { another?: boolean }): Promise<boolean>
  reset(): void
}

export interface BookingEngine {
  state: BookingState
  actions: BookingActions
  adapter: BookingAdapter
  /** True when the current step has what it needs to go forward. */
  canContinue: boolean
}
