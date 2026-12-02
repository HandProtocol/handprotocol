import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import type { BookingEngine, IntakeField } from '../types'
import { formatDate, slotTimeLabel, zoneLabel } from '../time'
import { durationLabel } from './copy'

export const DETAILS_FORM_ID = 'flow-details-form'

interface FieldProps {
  id: string
  label: string
  optional?: boolean
  error?: string
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode
}

function Field({ id, label, optional, error, children }: FieldProps) {
  const errorId = `${id}-error`
  return (
    <div className="flow-field" data-invalid={error ? true : undefined}>
      <label htmlFor={id}>
        {label}
        {optional ? <span className="flow-field__optional"> optional</span> : null}
      </label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': error ? errorId : undefined })}
      {error ? (
        <p className="flow-field__error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** One line that says what is being asked for. */
export function BookingSummary({ booking }: { booking: BookingEngine }) {
  const { service, slot, date, displayZone } = booking.state
  if (!service || !slot) return null
  const zone = zoneLabel(displayZone, slot.startsAt)
  return (
    <div className="flow-summary" role="group" aria-label="Your booking">
      <p className="flow-summary__name">{service.name}</p>
      <p className="flow-summary__when flow-num">
        <span>{formatDate(date ?? slot.date, 'en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
        <span>
          {slotTimeLabel(slot, displayZone)} {zone.short}
        </span>
        <span>{durationLabel(service.durationMin)}</span>
        {service.priceText ? <span>{service.priceText}</span> : null}
      </p>
    </div>
  )
}

export function DetailsStep({ booking }: { booking: BookingEngine }) {
  const { state, actions } = booking
  const formRef = useRef<HTMLFormElement>(null)
  const service = state.service
  const errors = state.submitError?.fields ?? {}
  const sending = state.submit === 'sending'

  // A refused form puts the visitor on the first thing to fix.
  const errorKeys = Object.keys(errors).join(',')
  const lastErrorKeys = useRef('')
  useEffect(() => {
    if (errorKeys && errorKeys !== lastErrorKeys.current && state.submit === 'failed') {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    }
    lastErrorKeys.current = errorKeys
  }, [errorKeys, state.submit])

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!sending) void actions.submit()
  }

  const intakeField = (field: IntakeField) => {
    const id = `flow-intake-${field.key}`
    const value = state.intake[field.key]
    const error = errors[`intake.${field.key}`]
    const text = typeof value === 'string' ? value : ''
    if (field.type === 'boolean') {
      return (
        <div className="flow-field flow-field--check" data-invalid={error ? true : undefined} key={field.key}>
          <label htmlFor={id}>
            <input id={id} type="checkbox" checked={value === true} aria-invalid={!!error} onChange={(event) => actions.setIntake(field.key, event.target.checked)} />
            <span>{field.label}</span>
          </label>
          {error ? <p className="flow-field__error">{error}</p> : null}
        </div>
      )
    }
    return (
      <Field key={field.key} id={id} label={field.label} optional={!field.required} error={error}>
        {(props) =>
          field.type === 'textarea' ? (
            <textarea {...props} rows={2} maxLength={field.max} required={field.required} value={text} onChange={(event) => actions.setIntake(field.key, event.target.value)} />
          ) : field.type === 'select' ? (
            <select {...props} required={field.required} value={text} onChange={(event) => actions.setIntake(field.key, event.target.value)}>
              <option value="">Choose one</option>
              {(field.options ?? []).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              {...props}
              type={field.type}
              inputMode={field.type === 'number' ? 'decimal' : undefined}
              maxLength={field.max}
              required={field.required}
              value={text}
              onChange={(event) => actions.setIntake(field.key, event.target.value)}
            />
          )
        }
      </Field>
    )
  }

  return (
    <form id={DETAILS_FORM_ID} className="flow-form" ref={formRef} noValidate onSubmit={onSubmit}>
      <BookingSummary booking={booking} />
      <Field id="flow-name" label="Name" error={errors.name}>
        {(props) => <input {...props} type="text" name="name" autoComplete="name" required value={state.customer.name} onChange={(event) => actions.setCustomer({ name: event.target.value })} />}
      </Field>
      <Field id="flow-email" label="Email" error={errors.email}>
        {(props) => (
          <input
            {...props}
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={state.customer.email}
            onChange={(event) => actions.setCustomer({ email: event.target.value })}
          />
        )}
      </Field>
      {service?.needsPhone ? (
        <Field id="flow-phone" label="Phone" error={errors.phone}>
          {(props) => (
            <input {...props} type="tel" name="tel" autoComplete="tel" inputMode="tel" required value={state.customer.phone ?? ''} onChange={(event) => actions.setCustomer({ phone: event.target.value })} />
          )}
        </Field>
      ) : null}
      {(service?.intake ?? []).map(intakeField)}
      <Field id="flow-note" label="Notes" optional error={errors.note}>
        {(props) => <textarea {...props} name="note" rows={2} value={state.note} onChange={(event) => actions.setNote(event.target.value)} />}
      </Field>
    </form>
  )
}

/** The message and the button under the form. Lives in the slab's foot so it never scrolls away. */
export function DetailsFoot({ booking, leaving }: { booking: BookingEngine; leaving: boolean }) {
  const { state, actions } = booking
  const error = state.step === 'details' ? state.submitError : undefined
  const sending = state.submit === 'sending' || leaving
  const instant = state.service?.mode === 'instant'
  const already = error?.code === 'already_requested'

  let label = instant ? 'Confirm booking' : 'Send request'
  if (sending) label = 'Sending'
  else if (error?.retryable) label = 'Try again'

  return (
    <>
      {error && !sending ? (
        <p className="flow-error flow-error--block" role="alert">
          {error.message}
        </p>
      ) : null}
      {already && !sending ? (
        <button type="button" className="flow-primary" onClick={() => void actions.submit({ another: true })}>
          Send it anyway
        </button>
      ) : (
        <button type="submit" form={DETAILS_FORM_ID} className="flow-primary" data-busy={sending || undefined} aria-disabled={sending || undefined}>
          {label}
        </button>
      )}
    </>
  )
}
