import { useRef, type KeyboardEvent } from 'react'
import type { BookingEngine } from '../types'
import { addDays, addMonths, formatDate, formatMonth, monthDates, monthGrid, monthOf, todayIn } from '../time'

interface Props {
  booking: BookingEngine
  onSelect: () => void
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function DateStep({ booking, onSelect }: Props) {
  const { state, actions } = booking
  const gridRef = useRef<HTMLDivElement>(null)

  const month = state.month
  const today = todayIn(state.displayZone)
  const weeks = monthGrid(month)
  const count = (date: string) => state.slotsByDay[date]?.length ?? 0
  const openDays = monthDates(month).filter((date) => count(date) > 0)

  const minMonth = monthOf(state.firstDate ?? today)
  const maxMonth = state.lastDate ? monthOf(state.lastDate) : undefined
  const canPrev = month > minMonth
  const canNext = maxMonth ? month < maxMonth : state.availability !== 'loading'
  const loading = state.availability === 'loading'
  const failed = state.availability === 'failed'

  const selected = state.date && monthOf(state.date) === month && count(state.date) > 0 ? state.date : undefined
  const tabStop = selected ?? openDays[0]

  const focusDay = (date: string) => {
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as HTMLElement).dataset?.date
    if (!from) return
    const index = openDays.indexOf(from)
    let to: string | undefined
    switch (event.key) {
      case 'ArrowLeft':
        to = openDays[index - 1]
        break
      case 'ArrowRight':
        to = openDays[index + 1]
        break
      case 'ArrowUp':
      case 'ArrowDown': {
        // Same weekday, the nearest week that has open times.
        const step = event.key === 'ArrowUp' ? -7 : 7
        for (let day = addDays(from, step); monthOf(day) === month; day = addDays(day, step)) {
          if (count(day) > 0) {
            to = day
            break
          }
        }
        break
      }
      case 'Home':
        to = openDays[0]
        break
      case 'End':
        to = openDays[openDays.length - 1]
        break
      case 'PageUp':
        if (canPrev) actions.showMonth(addMonths(month, -1))
        event.preventDefault()
        return
      case 'PageDown':
        if (canNext) actions.showMonth(addMonths(month, 1))
        event.preventDefault()
        return
      default:
        return
    }
    event.preventDefault()
    if (to) focusDay(to)
  }

  let status: React.ReactNode
  if (failed) {
    status = (
      <>
        <span className="flow-error">{state.availabilityError ?? 'The open days did not load.'}</span>{' '}
        <button type="button" className="flow-text-btn flow-text-btn--inline" onClick={actions.retryAvailability}>
          Try again
        </button>
      </>
    )
  } else if (loading && openDays.length === 0) {
    status = 'Finding open days.'
  } else if (openDays.length === 0) {
    status = (
      <>
        No open times in {formatMonth(month).split(' ')[0]}.{' '}
        {canNext ? (
          <button type="button" className="flow-text-btn flow-text-btn--inline" onClick={() => actions.showMonth(addMonths(month, 1))}>
            Next month
          </button>
        ) : null}
      </>
    )
  } else if (selected) {
    const open = count(selected)
    status = (
      <>
        <span className="flow-cal__picked">{formatDate(selected)}</span>
        <span className="flow-num">
          {open} {open === 1 ? 'time' : 'times'}
        </span>
      </>
    )
  } else {
    status = 'Bright days have open times.'
  }

  return (
    <div className="flow-cal" data-loading={loading}>
      <div className="flow-cal__bar">
        <button type="button" className="flow-cal__arrow" aria-label="Previous month" disabled={!canPrev} onClick={() => actions.showMonth(addMonths(month, -1))}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 3 5 8l5 5" />
          </svg>
        </button>
        <p className="flow-cal__month" id="flow-cal-month" aria-live="polite">
          {formatMonth(month)}
        </p>
        <button type="button" className="flow-cal__arrow" aria-label="Next month" disabled={!canNext} onClick={() => actions.showMonth(addMonths(month, 1))}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" />
          </svg>
        </button>
      </div>

      <div className="flow-cal__grid" role="grid" aria-labelledby="flow-cal-month" ref={gridRef} onKeyDown={onKeyDown}>
        <div className="flow-cal__week flow-cal__week--head" role="row">
          {WEEKDAYS.map((name) => (
            <span key={name} role="columnheader" aria-label={name}>
              {name[0]}
            </span>
          ))}
        </div>
        {weeks.map((week, index) => (
          <div className="flow-cal__week" role="row" key={index}>
            {week.map((date, cell) => {
              if (!date) return <span key={cell} role="gridcell" className="flow-cal__blank" />
              const day = Number(date.slice(8))
              const open = count(date)
              const isToday = date === today
              if (open === 0) {
                return (
                  <span key={cell} role="gridcell" className="flow-cal__day flow-cal__day--closed" data-today={isToday || undefined} aria-disabled="true">
                    {day}
                  </span>
                )
              }
              const isSelected = date === state.date
              return (
                <span key={cell} role="gridcell">
                  <button
                    type="button"
                    className="flow-cal__day"
                    data-date={date}
                    data-today={isToday || undefined}
                    data-selected={isSelected || undefined}
                    aria-pressed={isSelected}
                    aria-current={isToday ? 'date' : undefined}
                    aria-label={`${formatDate(date)}, ${open} ${open === 1 ? 'time' : 'times'} open`}
                    tabIndex={date === tabStop ? 0 : -1}
                    onClick={() => {
                      actions.selectDate(date)
                      onSelect()
                    }}
                  >
                    {day}
                  </button>
                </span>
              )
            })}
          </div>
        ))}
      </div>

      <p className="flow-cal__status" aria-live="polite">
        {status}
      </p>
    </div>
  )
}
