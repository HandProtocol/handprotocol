/**
 * Calendar files for a sent booking: an RFC 5545 .ics and a Google Calendar link.
 * A request is written as one: the title says it waits for confirmation and
 * the event is TENTATIVE until the backend says `confirmed`.
 */
import type { BookingResult, Service } from './types.ts'

export interface IcsOptions {
  /** DTSTAMP. Default now. */
  now?: number | Date
}

/** 20261202T160000Z */
export function icsUtc(instant: string | number | Date): string {
  const date = instant instanceof Date ? instant : new Date(instant)
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** TEXT escaping (RFC 5545 3.3.11). */
export function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

/** Fold a content line at 75 octets, never inside a UTF-8 character (RFC 5545 3.1). */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder()
  const out: string[] = []
  let current = ''
  let size = 0
  const limit = () => (out.length === 0 ? 75 : 74) // continuation lines start with a space
  for (const char of line) {
    const bytes = encoder.encode(char).length
    if (size + bytes > limit()) {
      out.push(current)
      current = ''
      size = 0
    }
    current += char
    size += bytes
  }
  out.push(current)
  return out.join('\r\n ')
}

export function eventTitle(result: BookingResult, service: Service, businessName: string): string {
  const base = `${service.name} with ${businessName}`
  return result.status === 'confirmed' ? base : `Requested: ${base} (waiting for confirmation)`
}

export function eventDetails(result: BookingResult, service: Service): string {
  const lines: string[] = []
  if (result.status !== 'confirmed') {
    lines.push('This is a request. It is not confirmed yet.')
    if (service.confirmNote) lines.push(service.confirmNote)
  }
  if (service.description) lines.push(service.description)
  if (result.manageUrl) lines.push(`Change or cancel: ${result.manageUrl}`)
  return lines.join('\n')
}

export function buildIcs(result: BookingResult, service: Service, businessName: string, options: IcsOptions = {}): string {
  const host = businessName.replace(/[^A-Za-z0-9.-]/g, '') || 'booking'
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${escapeIcsText(businessName)}//Booking//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:booking-${result.id.replace(/[^A-Za-z0-9_.-]/g, '')}@${host}`,
    `DTSTAMP:${icsUtc(options.now ?? Date.now())}`,
    `DTSTART:${icsUtc(result.startsAt)}`,
    `DTEND:${icsUtc(result.endsAt)}`,
    `SUMMARY:${escapeIcsText(eventTitle(result, service, businessName))}`,
    `DESCRIPTION:${escapeIcsText(eventDetails(result, service))}`,
    `STATUS:${result.status === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE'}`,
    'TRANSP:OPAQUE',
    ...(result.manageUrl ? [`URL:${result.manageUrl}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(foldIcsLine).join('\r\n') + '\r\n'
}

/** A file name for the download: "koh-lol-15-minute-call.ics". */
export function icsFileName(service: Service, businessName: string): string {
  const slug = `${businessName} ${service.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${slug || 'booking'}.ics`
}

export function googleCalendarUrl(result: BookingResult, service: Service, businessName: string): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: eventTitle(result, service, businessName),
    dates: `${icsUtc(result.startsAt)}/${icsUtc(result.endsAt)}`,
    details: eventDetails(result, service),
  })
  return `https://calendar.google.com/calendar/render?${params}`
}
