import type { BookingEngine } from '../types'
import { durationLabel } from './copy'

interface Props {
  booking: BookingEngine
  onSelect: () => void
}

/** Full-width rows, a hairline between, a turquoise marker on the chosen one. */
export function ServiceStep({ booking, onSelect }: Props) {
  const { state, actions } = booking

  if (state.services.length === 0) {
    return <p className="flow-note">Nothing is open for booking right now.</p>
  }

  return (
    <fieldset className="flow-rows">
      <legend className="flow-sr">Choose what to book</legend>
      {state.services.map((service) => {
        const selected = state.service?.key === service.key
        return (
          <label key={service.key} className="flow-row" data-selected={selected}>
            <input
              className="flow-row__input"
              type="radio"
              name="flow-service"
              value={service.key}
              checked={selected}
              onChange={() => {
                actions.selectService(service.key)
                onSelect()
              }}
            />
            <span className="flow-row__text">
              <span className="flow-row__name">{service.name}</span>
              <span className="flow-row__desc">{service.description}</span>
            </span>
            <span className="flow-row__side">
              <span className="flow-num">{durationLabel(service.durationMin)}</span>
              {service.priceText ? <span className="flow-row__price">{service.priceText}</span> : null}
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}
