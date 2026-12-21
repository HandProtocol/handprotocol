import { useEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import type { BookingEngine, BookingResult, BookingStep, Service } from '../types'
import { Confirmation } from './Confirmation'
import { countedSteps, FALLBACK_BOOKING_URL, STEP_COPY, stepNumber } from './copy'
import { DateStep } from './DateStep'
import { DetailsFoot, DetailsStep } from './DetailsStep'
import { ServiceStep } from './ServiceStep'
import { TimeStep } from './TimeStep'
import { useHeld } from './useHeld'

type Position = 'left' | 'center' | 'right'
type Cue = 'select' | 'advance' | 'back' | 'error' | 'bloom'

interface Props {
  booking: BookingEngine
  visible: boolean
  position: Position
  onCue: (name: Cue) => void
  /** Skip the film: every step on one panel. */
  express: boolean
  onExpress: (on: boolean) => void
}

/** A field the keyboard opens for (or a select): the things that must stay in view while it is up. */
function isTextField(target: unknown): target is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return false
  return target.type !== 'radio'
}

/** Keep in step with the leave transition in flow.css. */
const LEAVE_MS = 360
/** Steps the slab can step back through without leaving. */
const BACK_ORDER: ReadonlyArray<BookingStep | 'express'> = ['service', 'date', 'time', 'details']

/**
 * The one calm thing in the room: a slab of dark still water that holds the
 * step on screen. It keeps showing the step it had while it leaves, and only
 * takes up the next one (and the next side of the screen) once it is out of sight.
 */
/** The same query as the stylesheet's phone layout, where every step's slab sits in one place. */
const ONE_PLACE_QUERY = '(max-width: 720px), (max-aspect-ratio: 4/5)'

function useOnePlace(): boolean {
  const [one, setOne] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(ONE_PLACE_QUERY).matches)
  useEffect(() => {
    const query = window.matchMedia?.(ONE_PLACE_QUERY)
    if (!query) return
    const onChange = () => setOne(query.matches)
    onChange()
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return one
}

export function BookingContainer({ booking, visible, position, onCue, express, onExpress }: Props) {
  const { state, actions, adapter } = booking
  const rootRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  // On one panel the steps advance underneath without the slab leaving and coming back.
  const heldStep = express && state.step !== 'done' ? 'express' : state.step
  // Going forward, the slab leaves and comes back with the film. Going back, it stays and only its
  // contents change: a new round starts only on a step further on (or the ending, or the panel mode).
  const round = useRef<{ step: BookingStep | 'express'; n: number; steps: Map<number, BookingStep | 'express'> }>({
    step: heldStep,
    n: 0,
    steps: new Map(),
  })
  if (heldStep !== round.current.step) {
    const before = BACK_ORDER.indexOf(round.current.step)
    const after = BACK_ORDER.indexOf(heldStep)
    const back = before >= 0 && after >= 0 && after < before
    round.current.step = heldStep
    if (!back) round.current.n += 1
    round.current.steps.delete(round.current.n - 2)
  }
  round.current.steps.set(round.current.n, heldStep)
  // A phone gives the slab one place, so a step that would move it to the other side does not move it there.
  const onePlace = useOnePlace()
  const { shown, open } = useHeld(`${round.current.n}|${onePlace ? 'one' : position}`, visible, LEAVE_MS)
  const [shownRound, heldPosition] = shown.split('|') as [string, Position | 'one']
  const shownPosition = heldPosition === 'one' ? position : heldPosition
  const step = round.current.steps.get(Number(shownRound)) ?? heldStep
  const leaving = shownRound !== String(round.current.n)
  const view: BookingStep | 'boot' | 'express' = state.boot === 'ready' ? step : 'boot'

  // The ending outlives a reset by one fade.
  const kept = useRef<{ result: BookingResult; service: Service; email: string } | null>(null)
  if (state.result) {
    const service = state.services.find((item) => item.key === state.result?.serviceKey) ?? state.service
    if (service) kept.current = { result: state.result, service, email: state.customer.email.trim() }
  }

  /* ---------- focus and the spoken step ---------- */

  const [announcement, setAnnouncement] = useState('')
  const focusedView = useRef<string | null>(null)
  useEffect(() => {
    if (!open || focusedView.current === view) return
    const first = focusedView.current === null
    focusedView.current = view
    // The first time, leave focus where the visitor has it; after that, each new step takes it.
    if (!first) headingRef.current?.focus({ preventScroll: true })
    if (view === 'boot') {
      setAnnouncement('Booking did not load.')
    } else if (view === 'done') {
      setAnnouncement(STEP_COPY.done.heading)
    } else if (view === 'express') {
      setAnnouncement('Book a time. Every step on one page.')
    } else {
      const counted = countedSteps(state.steps)
      setAnnouncement(`Step ${counted.indexOf(view) + 1} of ${counted.length}: ${STEP_COPY[view].label}`)
    }
  }, [open, view, state.steps])

  /* ---------- phones: stay above the keyboard ---------- */

  useEffect(() => {
    const viewport = window.visualViewport
    const root = rootRef.current
    if (!viewport || !root) return
    let frame = 0
    const update = () => {
      const covered = window.innerHeight - viewport.height - viewport.offsetTop
      const keyboard = covered > 80
      root.style.setProperty('--flow-keyboard', `${keyboard ? Math.round(covered) : 0}px`)
      root.style.setProperty('--flow-visible-height', `${Math.round(viewport.height)}px`)
      // Where the visible part ends, measured in the page: the slab's ceiling under the header is counted from here.
      root.style.setProperty('--flow-visible-bottom', `${Math.round(viewport.offsetTop + viewport.height)}px`)
      root.toggleAttribute('data-keyboard', keyboard)
    }
    // The keyboard arrives after the focus that asked for it, and the slab is shorter once it has:
    // bring the field being typed in back to the middle of what is left. Only the slab's own body moves.
    const resized = () => {
      update()
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        const field = document.activeElement
        const body = root.querySelector<HTMLElement>('.flow-booking__body')
        if (!body || !isTextField(field) || !body.contains(field)) return
        const box = field.getBoundingClientRect()
        const frameBox = body.getBoundingClientRect()
        body.scrollTop += box.top + box.height / 2 - (frameBox.top + frameBox.height / 2)
      })
    }
    update()
    viewport.addEventListener('resize', resized)
    viewport.addEventListener('scroll', update)
    return () => {
      window.cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', resized)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  const keepInView = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target
    if (!isTextField(target)) return
    window.setTimeout(() => target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 280)
  }

  /* ---------- what the slab holds ---------- */

  const select = () => onCue('select')
  const sending = state.submit === 'sending'
  const busy = state.boot === 'loading' || sending || (state.availability === 'loading' && (view === 'date' || view === 'time'))
  const canBack = view !== 'boot' && view !== 'done' && view !== 'express' && state.steps.indexOf(view) > 0
  // The way past the film, and back to it.
  const modeSwitch =
    view === 'express' ? (
      <button type="button" className="flow-text-btn" onClick={() => onExpress(false)}>
        Watch the film
      </button>
    ) : view === 'service' ? (
      <button type="button" className="flow-text-btn" onClick={() => onExpress(true)}>
        Skip the film
      </button>
    ) : null

  let eyebrow: ReactNode
  let heading: string
  let lede: ReactNode = null
  let body: ReactNode = null
  let foot: ReactNode = null

  const continueButton = (
    <button type="button" className="flow-primary" disabled={!leaving && !booking.canContinue} onClick={() => actions.next()}>
      Continue
    </button>
  )

  if (view === 'boot') {
    eyebrow = 'koh.lol'
    heading = state.boot === 'loading' ? 'One moment.' : 'The times did not load.'
    lede = state.boot === 'loading' ? 'Finding the open times.' : (state.bootError ?? 'Something got in the way.')
    body = (
      <p className="flow-note">
        You can also{' '}
        <a className="flow-link" href={FALLBACK_BOOKING_URL}>
          book on kohsi.net
        </a>
        .
      </p>
    )
    foot = (
      <button type="button" className="flow-primary" disabled={state.boot === 'loading'} onClick={actions.retryBoot}>
        Try again
      </button>
    )
  } else if (view === 'express') {
    eyebrow = 'koh.lol'
    heading = 'Book a time.'
    lede = 'Everything on one page.'
    body = (
      <div className="flow-express">
        <section className="flow-express__part" aria-label="What to book">
          <p className="flow-express__label">{STEP_COPY.service.label}</p>
          <ServiceStep booking={booking} onSelect={select} />
        </section>
        {state.service ? (
          <section className="flow-express__part" aria-label="Day">
            <p className="flow-express__label">{STEP_COPY.date.label}</p>
            <DateStep booking={booking} onSelect={select} />
          </section>
        ) : null}
        {state.service && state.date ? (
          <section className="flow-express__part" aria-label="Time">
            <p className="flow-express__label">{STEP_COPY.time.label}</p>
            <TimeStep booking={booking} onSelect={select} />
          </section>
        ) : null}
        {state.slot ? (
          <section className="flow-express__part" aria-label="Your details">
            <p className="flow-express__label">{STEP_COPY.details.label}</p>
            <DetailsStep booking={booking} />
          </section>
        ) : null}
      </div>
    )
    foot = state.slot && state.step === 'details' ? <DetailsFoot booking={booking} leaving={false} /> : null
  } else {
    const copy = STEP_COPY[view]
    heading = copy.heading
    eyebrow = (
      <>
        <span className="flow-num">{stepNumber(state.steps, view)}</span>
        <span aria-hidden="true"> · </span>
        {copy.eyebrow}
      </>
    )
    if (view === 'service') {
      lede = "Let's find a moment to connect."
      body = <ServiceStep booking={booking} onSelect={select} />
      foot = continueButton
    } else if (view === 'date') {
      lede = state.service?.name
      body = <DateStep booking={booking} onSelect={select} />
      foot = continueButton
    } else if (view === 'time') {
      body = <TimeStep booking={booking} onSelect={select} />
      foot = continueButton
    } else if (view === 'details') {
      body = <DetailsStep booking={booking} />
      foot = <DetailsFoot booking={booking} leaving={leaving} />
    } else {
      lede = 'Somewhere in infinity, we made time to meet.'
      body = kept.current ? (
        <Confirmation result={kept.current.result} service={kept.current.service} email={kept.current.email} adapter={adapter} displayZone={state.displayZone} onAgain={actions.reset} />
      ) : null
    }
  }

  return (
    <section
      ref={rootRef}
      className="flow-booking"
      aria-label="Book a time"
      data-open={open}
      data-position={shownPosition}
      data-view={view}
      data-busy={busy || undefined}
      aria-hidden={!open}
      inert={!open}
    >
      <span className="flow-booking__waterline" aria-hidden="true" />
      <div className="flow-booking__inner">
        <div className="flow-booking__body" key={view} onFocus={keepInView}>
          <header className="flow-booking__head">
            <div className="flow-booking__meta">
              <p className="flow-eyebrow">{eyebrow}</p>
              {canBack ? (
                <button type="button" className="flow-text-btn" disabled={sending} onClick={actions.back}>
                  Back
                </button>
              ) : null}
              {modeSwitch}
            </div>
            <h2 className="flow-heading" ref={headingRef} tabIndex={-1}>
              {heading}
            </h2>
            {lede ? <p className="flow-lede">{lede}</p> : null}
          </header>
          {body}
        </div>
        {foot ? <div className="flow-booking__foot">{foot}</div> : null}
        {adapter.isMock ? <p className="flow-booking__demo">Demo mode. Nothing is sent.</p> : null}
      </div>
      <p className="flow-sr" aria-live="polite">
        {announcement}
      </p>
    </section>
  )
}
