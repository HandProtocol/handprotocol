import type { BookingEngine, TimeSlot } from '../types'
import { formatDate, sameSlot, slotTimeLabel, zoneLabel, zonedParts } from '../time'

interface Props {
  booking: BookingEngine
  onSelect: () => void
}

const GROUP_FROM = 9

function grouped(slots: TimeSlot[], zone: string): { label: string; slots: TimeSlot[] }[] {
  if (slots.length < GROUP_FROM) return [{ label: '', slots }]
  const parts: Record<string, TimeSlot[]> = { Morning: [], Afternoon: [], Evening: [] }
  for (const slot of slots) {
    const hour = zonedParts(slot.startsAt, zone).hour
    parts[hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening'].push(slot)
  }
  return Object.entries(parts)
    .filter(([, list]) => list.length > 0)
    .map(([label, list]) => ({ label, slots: list }))
}

export function TimeStep({ booking, onSelect }: Props) {
  const { state, actions } = booking
  const zone = state.displayZone
  const slots = state.date ? (state.slotsByDay[state.date] ?? []) : []
  const zoneName = zoneLabel(zone, slots[0]?.startsAt ?? Date.now())
  const loading = state.availability === 'loading'
  const slotGone = state.step === 'time' && state.submitError ? state.submitError.message : undefined

  return (
    <div className="flow-times">
      <p className="flow-times__day">
        {state.date ? <span className="flow-times__date">{formatDate(state.date)}</span> : null}
        <span className="flow-times__zone">
          Times shown in {zoneName.name}
          {zoneName.short && zoneName.short !== zoneName.name ? ` (${zoneName.short})` : ''}
        </span>
      </p>

      {slotGone ? (
        <p className="flow-error flow-error--block" role="alert">
          {slotGone}
        </p>
      ) : null}

      {state.availability === 'failed' ? (
        <p className="flow-note">
          <span className="flow-error">{state.availabilityError ?? 'The times did not load.'}</span>{' '}
          <button type="button" className="flow-text-btn flow-text-btn--inline" onClick={actions.retryAvailability}>
            Try again
          </button>
        </p>
      ) : slots.length === 0 ? (
        <p className="flow-note" aria-live="polite">
          {loading ? 'Finding open times.' : 'No times left on this day. Go back and choose another.'}
        </p>
      ) : (
        grouped(slots, zone).map((group) => (
          <div className="flow-times__group" key={group.label || 'all'} role="group" aria-label={group.label || 'Times'}>
            {group.label ? (
              <p className="flow-times__label" aria-hidden="true">
                {group.label}
              </p>
            ) : null}
            <div className="flow-times__grid">
              {group.slots.map((slot) => {
                const selected = sameSlot(slot, state.slot)
                const label = slotTimeLabel(slot, zone)
                const [clock, half] = label.split(/\s+/)
                return (
                  <button
                    key={slot.startsAt}
                    type="button"
                    className="flow-chip"
                    aria-pressed={selected}
                    aria-label={label}
                    onClick={() => {
                      actions.selectSlot(slot)
                      onSelect()
                    }}
                  >
                    {clock}
                    {half ? <small>{half}</small> : null}
                  </button>
                )
              })}
            </div>
          </div>
        ))
      )}
    </div>
  )
}
