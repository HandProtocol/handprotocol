/**
 * Time-zone helpers, built on Intl only.
 *
 * Two calendars meet here. The business answers in its own zone (dates like
 * "2026-12-02" and time ids like "10:00"), and those are what get sent back.
 * The visitor SEES everything in their own zone. A business day can land on
 * two visitor dates (or on the next one entirely), so slots are regrouped by
 * the visitor-local date of their UTC start.
 *
 * Plain dates (YYYY-MM-DD) and months (YYYY-MM) are handled as calendar
 * values through UTC noon, so no zone or DST can shift them.
 */
import type { TimeSlot } from './types.ts'

export interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  /** 0 = Sunday. */
  weekday: number
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    })
    partsFormatters.set(zone, formatter)
  }
  return formatter
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

function toMs(instant: string | number | Date): number {
  return instant instanceof Date ? instant.getTime() : typeof instant === 'number' ? instant : Date.parse(instant)
}

/** True when the runtime knows this IANA zone. */
export function isValidZone(zone: string | undefined | null): zone is string {
  if (!zone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** The visitor's own zone, or UTC when the browser will not say. */
export function visitorZone(): string {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
    return isValidZone(zone) ? zone : 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Wall-clock parts of an instant in a zone. */
export function zonedParts(instant: string | number | Date, zone: string): ZonedParts {
  const parts = partsFormatter(zone).formatToParts(new Date(toMs(instant)))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '0'
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
  }
}

/** The zone's offset from UTC at an instant, in minutes (Chicago in winter: -360). */
export function zoneOffsetMinutes(instant: string | number | Date, zone: string): number {
  const ms = toMs(instant)
  const p = zonedParts(ms, zone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000)
}

/**
 * The UTC instant (ISO) of a wall-clock time in a zone. A time that does not
 * exist (inside a spring-forward gap) moves forward by the gap, as clocks do.
 */
export function zonedTimeToUtc(date: string, time: string, zone: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const wall = Date.UTC(y, m - 1, d, hh, mm)
  let guess = wall - zoneOffsetMinutes(wall, zone) * 60000
  const second = wall - zoneOffsetMinutes(guess, zone) * 60000
  if (second !== guess) {
    // Near a change: take the reading that round-trips, else the later one (a gap).
    const roundTrips = (candidate: number) => {
      const p = zonedParts(candidate, zone)
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) === wall
    }
    guess = roundTrips(second) ? second : roundTrips(guess) ? guess : Math.max(guess, second)
  }
  return new Date(guess).toISOString()
}

/** The calendar date (YYYY-MM-DD) of an instant in a zone. */
export function localDate(instant: string | number | Date, zone: string): string {
  const p = zonedParts(instant, zone)
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`
}

/** Today's date in a zone. */
export function todayIn(zone: string, now: number | Date = Date.now()): string {
  return localDate(now, zone)
}

/** The visitor-local date a slot falls on. */
export function slotLocalDate(slot: TimeSlot, zone: string): string {
  return localDate(slot.startsAt, zone)
}

/** "10:00 AM" in the given zone. */
export function formatTime(instant: string | number | Date, zone: string, locale = 'en-US'): string {
  return new Intl.DateTimeFormat(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(toMs(instant)))
}

/** A slot's start, as the visitor reads it: "10:00 AM". */
export function slotTimeLabel(slot: TimeSlot, zone: string, locale = 'en-US'): string {
  return formatTime(slot.startsAt, zone, locale)
}

/** "10:00 AM to 10:30 AM". */
export function slotRangeLabel(slot: TimeSlot, zone: string, locale = 'en-US'): string {
  return `${formatTime(slot.startsAt, zone, locale)} to ${formatTime(slot.endsAt, zone, locale)}`
}

/* ---------- plain dates and months ---------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/

export const isDate = (value: unknown): value is string => typeof value === 'string' && DATE_RE.test(value)
export const isMonth = (value: unknown): value is string => typeof value === 'string' && MONTH_RE.test(value)

function noonOf(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12))
}

function dateOfUtc(at: Date): string {
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`
}

export function addDays(date: string, days: number): string {
  const at = noonOf(date)
  at.setUTCDate(at.getUTCDate() + days)
  return dateOfUtc(at)
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((noonOf(b).getTime() - noonOf(a).getTime()) / 86400000)
}

/** 0 = Sunday. */
export function weekdayOf(date: string): number {
  return noonOf(date).getUTCDay()
}

export function monthOf(date: string): string {
  return date.slice(0, 7)
}

export function addMonths(month: string, months: number): string {
  const [y, m] = month.split('-').map(Number)
  const index = y * 12 + (m - 1) + months
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1)}`
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** First and last dates of a month. */
export function monthBounds(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: `${month}-${pad(daysInMonth(month))}` }
}

/** Every date of a month. */
export function monthDates(month: string): string[] {
  return Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`)
}

/** The month as weeks of 7 cells, null outside the month. weekStart 0 = Sunday. */
export function monthGrid(month: string, weekStart = 0): (string | null)[][] {
  const dates = monthDates(month)
  const lead = (weekdayOf(dates[0]) - weekStart + 7) % 7
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...dates]
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (string | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** "Wednesday, December 2". */
export function formatDate(date: string, locale = 'en-US', options: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' }): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(noonOf(date))
}

/** "December 2026". */
export function formatMonth(month: string, locale = 'en-US'): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(noonOf(`${month}-01`))
}

/* ---------- zone names ---------- */

export interface ZoneLabel {
  /** "Central Time", or the city when the runtime has no generic name. */
  name: string
  /** "CST", "CDT", or "GMT+9". */
  short: string
  /** "Chicago". */
  city: string
}

function zonePart(zone: string, at: Date, style: string, locale: string): string {
  try {
    const options = { timeZone: zone, timeZoneName: style } as Intl.DateTimeFormatOptions
    return new Intl.DateTimeFormat(locale, options).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? ''
  } catch {
    return ''
  }
}

/** A zone as a person reads it, at a given moment (DST changes the short name). */
export function zoneLabel(zone: string, at: string | number | Date = Date.now(), locale = 'en-US'): ZoneLabel {
  const when = new Date(toMs(at))
  const city = (zone.split('/').pop() ?? zone).replace(/_/g, ' ')
  const generic = zonePart(zone, when, 'longGeneric', locale)
  const short = zonePart(zone, when, 'short', locale) || zone
  // Without a real generic name, Intl answers with an offset ("GMT+09:00"); a city reads better.
  const name = generic && !/^GMT|^UTC/.test(generic) ? generic : zone === 'UTC' || zone === 'Etc/UTC' ? 'UTC' : city
  return { name, short, city }
}

/* ---------- slots ---------- */

/** Open slots grouped by the visitor-local date of their start, each day sorted by start. */
export function groupSlotsByDay(slots: readonly TimeSlot[], zone: string): Record<string, TimeSlot[]> {
  const byDay: Record<string, TimeSlot[]> = {}
  for (const slot of slots) {
    const day = slotLocalDate(slot, zone)
    ;(byDay[day] ??= []).push(slot)
  }
  for (const day of Object.keys(byDay)) byDay[day].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  return byDay
}

/** The same slot, by what is sent back for it. */
export function sameSlot(a: TimeSlot | undefined, b: TimeSlot | undefined): boolean {
  return !!a && !!b && a.date === b.date && a.timeId === b.timeId && a.startsAt === b.startsAt
}
