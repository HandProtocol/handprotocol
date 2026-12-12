import { useEffect, useMemo } from 'react'
import type { BookingAdapter, BookingResult, Service } from '../types'
import { buildIcs, googleCalendarUrl, icsFileName } from '../ics'
import { formatDate, formatTime, localDate, zoneLabel } from '../time'
import { durationLabel } from './copy'

interface Props {
  result: BookingResult
  service: Service
  /** Where Kohsi sends the receipt. Empty when the visitor gave none. */
  email: string
  adapter: BookingAdapter
  displayZone: string
  onAgain: () => void
}

export function Confirmation({ result, service, email, adapter, displayZone, onAgain }: Props) {
  const requested = result.status !== 'confirmed'
  const zone = zoneLabel(displayZone, result.startsAt)

  const icsUrl = useMemo(() => {
    const file = new Blob([buildIcs(result, service, adapter.businessName)], { type: 'text/calendar;charset=utf-8' })
    return URL.createObjectURL(file)
  }, [result, service, adapter.businessName])
  useEffect(() => () => URL.revokeObjectURL(icsUrl), [icsUrl])

  return (
    <div className="flow-done">
      <div className="flow-done__status">
        {requested ? (
          <>
            <p className="flow-done__state">Your request is with koH.</p>
            <p>
              {email ? (
                <>
                  A receipt is on its way to <span className="flow-done__email">{email}</span>.{' '}
                </>
              ) : null}
              {service.confirmNote ? `${service.confirmNote} ` : ''}
              You will get another email when it is confirmed.
            </p>
          </>
        ) : (
          <>
            <p className="flow-done__state">You are booked.</p>
            {email ? (
              <p>
                The details are on their way to <span className="flow-done__email">{email}</span>.
              </p>
            ) : null}
          </>
        )}
      </div>

      <dl className="flow-done__details">
        <div>
          <dt>What</dt>
          <dd>
            {service.name}
            <span className="flow-num"> · {durationLabel(service.durationMin)}</span>
          </dd>
        </div>
        <div>
          <dt>When</dt>
          <dd className="flow-num">
            {formatDate(localDate(result.startsAt, displayZone))}
            <br />
            {formatTime(result.startsAt, displayZone)} to {formatTime(result.endsAt, displayZone)} {zone.short}
          </dd>
        </div>
      </dl>

      <div className="flow-done__actions">
        <p className="flow-done__label" id="flow-done-cal">
          Add to calendar
        </p>
        <ul aria-labelledby="flow-done-cal">
          <li>
            <a className="flow-link" href={icsUrl} download={icsFileName(service, adapter.businessName)}>
              Calendar file (.ics)
            </a>
          </li>
          <li>
            <a className="flow-link" href={googleCalendarUrl(result, service, adapter.businessName)} target="_blank" rel="noopener noreferrer">
              Google Calendar
            </a>
          </li>
        </ul>
      </div>

      <p className="flow-done__more">
        {result.manageUrl ? (
          <a className="flow-link" href={result.manageUrl} target="_blank" rel="noopener noreferrer">
            Change or cancel
          </a>
        ) : null}
        <button type="button" className="flow-text-btn" onClick={onAgain}>
          Book another time
        </button>
      </p>
    </div>
  )
}
