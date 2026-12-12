import type { BookingStep } from '../types'

/** Words for each step. Plain and few. */
export const STEP_COPY: Record<BookingStep, { eyebrow: string; heading: string; label: string }> = {
  service: { eyebrow: 'The invitation', heading: 'Make time.', label: 'Make time' },
  date: { eyebrow: 'The day', heading: 'Choose a day.', label: 'Choose a day' },
  time: { eyebrow: 'The hour', heading: 'Choose a time.', label: 'Choose a time' },
  details: { eyebrow: 'The details', heading: 'Your details.', label: 'Your details' },
  done: { eyebrow: 'The garden', heading: 'Everything flows.', label: 'Everything flows' },
}

/** The steps a visitor counts: everything but the ending. */
export function countedSteps(steps: readonly BookingStep[]): BookingStep[] {
  return steps.filter((step) => step !== 'done')
}

export function stepNumber(steps: readonly BookingStep[], step: BookingStep): string {
  return String(steps.indexOf(step) + 1).padStart(2, '0')
}

export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

export const FALLBACK_BOOKING_URL = 'https://kohsi.net/book/kohdotlol'
