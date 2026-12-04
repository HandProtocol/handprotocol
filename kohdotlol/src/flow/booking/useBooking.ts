/**
 * useBooking: the booking brain as a React hook. The rules live in
 * bookingLogic.ts (pure, tested); this file adds the effects: booting,
 * loading availability, sending, and keeping in-progress choices in
 * sessionStorage so a reload does not lose them.
 *
 * State is advanced synchronously through a ref, so actions called one after
 * another in the same handler (selectSlot then next) see each other.
 *
 * Notes for the UI:
 *  - `state.businessZone` is '' until the first availability answer.
 *  - `retryAvailability()` loads again after `availability === 'failed'`.
 *  - `state.firstDate` / `state.lastDate` (visitor-local) bound the months worth showing.
 *  - Field errors after a failed submit are in `state.submitError.fields`, keyed
 *    'name', 'email', 'phone', 'note', 'intake.<key>'. Editing a field clears its error.
 *  - On `already_requested`, offer `submit({ another: true })`.
 *  - `next()` never sends: on the details step use `submit()`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookingError } from './types.ts'
import type { BookingActions, BookingAdapter, BookingEngine, BookingStep, Customer, TimeSlot } from './types.ts'
import {
  SAVE_KEY,
  asBookingError,
  bookingReducer,
  canContinue as canContinueOf,
  initialFlowState,
  isAbort,
  mintKey,
  nextAttempt,
  parseSaved,
  plannedRanges,
  requestOf,
  signatureOf,
  snapshotOf,
  validateDetails,
} from './bookingLogic.ts'
import type { Attempt, FlowAction, FlowState } from './bookingLogic.ts'
import { todayIn, visitorZone } from './time.ts'

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

function readSaved() {
  try {
    return parseSaved(storage()?.getItem(SAVE_KEY) ?? null)
  } catch {
    return null
  }
}

function writeSaved(state: FlowState) {
  try {
    const store = storage()
    if (!store) return
    const snapshot = snapshotOf(state)
    if (snapshot) store.setItem(SAVE_KEY, JSON.stringify(snapshot))
    else if (state.result) store.removeItem(SAVE_KEY)
  } catch {
    // Storage full or blocked: the flow works without it.
  }
}

const BOOT_ERROR = 'Booking could not load. Check your connection and try again.'
const AVAILABILITY_ERROR = 'Open times could not load. Try again.'

function createInitial(): FlowState {
  const zone = visitorZone()
  return initialFlowState({ displayZone: zone, today: todayIn(zone) })
}

export function useBooking(adapter: BookingAdapter): BookingEngine {
  const [state, setState] = useState<FlowState>(createInitial)
  const stateRef = useRef(state)
  const [bootTick, setBootTick] = useState(0)
  const [availabilityTick, setAvailabilityTick] = useState(0)
  const requestCounter = useRef(0)
  const attemptRef = useRef<Attempt | null>(null)
  const inflightRef = useRef<Promise<boolean> | null>(null)
  const mounted = useRef(true)

  const dispatch = useCallback((action: FlowAction) => {
    const next = bookingReducer(stateRef.current, action)
    if (next === stateRef.current) return
    stateRef.current = next
    setState(next)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /* boot */
  useEffect(() => {
    const controller = new AbortController()
    dispatch({ type: 'boot/start' })
    adapter.listServices(controller.signal).then(
      (services) => {
        if (!controller.signal.aborted) dispatch({ type: 'boot/ok', services, saved: readSaved() })
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return
        const message = error instanceof BookingError && error.code !== 'unknown' ? error.message : BOOT_ERROR
        dispatch({ type: 'boot/failed', message })
      },
    )
    return () => controller.abort()
  }, [adapter, bootTick, dispatch])

  /* availability: fetch whatever the month on show still lacks */
  const serviceKey = state.service?.key
  const planned = state.boot === 'ready' ? plannedRanges(state) : []
  const plannedKey = planned.map((range) => `${range.from}/${range.to}`).join(',')
  useEffect(() => {
    if (!serviceKey) return
    const ranges = plannedRanges(stateRef.current)
    if (ranges.length === 0) {
      if (stateRef.current.availability !== 'ready') dispatch({ type: 'availability/done', id: stateRef.current.availabilityRequest })
      return
    }
    const controller = new AbortController()
    const id = ++requestCounter.current
    dispatch({ type: 'availability/start', id })
    Promise.all(ranges.map((range) => adapter.getAvailability(serviceKey, range, controller.signal).then((answer) => ({ range, answer })))).then(
      (answers) => {
        if (controller.signal.aborted) return
        for (const { range, answer } of answers) dispatch({ type: 'availability/loaded', serviceKey, range, answer })
        dispatch({ type: 'availability/done', id })
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return
        const message = error instanceof BookingError && error.code !== 'unknown' ? error.message : AVAILABILITY_ERROR
        dispatch({ type: 'availability/done', id, error: message })
      },
    )
    return () => controller.abort()
  }, [adapter, serviceKey, plannedKey, availabilityTick, dispatch])

  /* keep in-progress choices across a reload */
  useEffect(() => {
    if (state.boot === 'ready') writeSaved(state)
  }, [state])

  const submit = useCallback(
    (options: { another?: boolean } = {}): Promise<boolean> => {
      if (inflightRef.current) return inflightRef.current
      const current = stateRef.current
      if (current.step === 'done' && current.result) return Promise.resolve(true)
      if (current.step !== 'details' || current.boot !== 'ready') return Promise.resolve(false)
      const problems = validateDetails(current.service, current.customer, current.intake, current.note)
      if (Object.keys(problems).length > 0) {
        dispatch({ type: 'submit/failed', error: new BookingError('validation', 'Some details need a look.', { retryable: false, fields: problems }) })
        return Promise.resolve(false)
      }
      const request = requestOf(current, options.another === true)
      if (!request) {
        dispatch({ type: 'submit/failed', error: new BookingError('validation', 'Pick a time first.', { retryable: false }) })
        return Promise.resolve(false)
      }
      const attempt = nextAttempt(attemptRef.current, signatureOf(request), mintKey)
      attemptRef.current = attempt
      dispatch({ type: 'submit/start' })
      const sent = adapter
        .createBooking({ ...request, idempotencyKey: attempt.key })
        .then(
          (result) => {
            attemptRef.current = null
            if (mounted.current) dispatch({ type: 'submit/ok', result })
            try {
              storage()?.removeItem(SAVE_KEY)
            } catch {
              // ignore
            }
            return true
          },
          (error: unknown) => {
            const failure = asBookingError(error)
            if (!mounted.current) return false
            if (failure.code === 'slot_unavailable') {
              dispatch({ type: 'submit/slot-gone', error: failure, slot: request.slot, serviceKey: request.serviceKey })
              setAvailabilityTick((tick) => tick + 1)
            } else {
              dispatch({ type: 'submit/failed', error: failure })
            }
            return false
          },
        )
        .finally(() => {
          inflightRef.current = null
        })
      inflightRef.current = sent
      return sent
    },
    [adapter, dispatch],
  )

  const actions = useMemo<BookingActions>(
    () => ({
      retryBoot: () => {
        if (stateRef.current.boot === 'failed') setBootTick((tick) => tick + 1)
      },
      selectService: (key: string) => dispatch({ type: 'service', key }),
      showMonth: (month: string) => dispatch({ type: 'month', month }),
      retryAvailability: () => {
        if (stateRef.current.service && stateRef.current.availability !== 'loading') setAvailabilityTick((tick) => tick + 1)
      },
      selectDate: (date: string) => dispatch({ type: 'date', date }),
      selectSlot: (slot: TimeSlot) => dispatch({ type: 'slot', slot }),
      setCustomer: (patch: Partial<Customer>) => dispatch({ type: 'customer', patch }),
      setNote: (note: string) => dispatch({ type: 'note', note }),
      setIntake: (key: string, value: string | boolean) => dispatch({ type: 'intake', key, value }),
      next: () => {
        if (!canContinueOf(stateRef.current)) return false
        dispatch({ type: 'next' })
        return true
      },
      back: () => dispatch({ type: 'back' }),
      goToStep: (step: BookingStep) => dispatch({ type: 'goto', step }),
      submit,
      reset: () => {
        if (inflightRef.current) return
        attemptRef.current = null
        dispatch({ type: 'reset' })
      },
    }),
    [dispatch, submit],
  )

  return useMemo<BookingEngine>(() => ({ state, actions, adapter, canContinue: canContinueOf(state) }), [state, actions, adapter])
}
