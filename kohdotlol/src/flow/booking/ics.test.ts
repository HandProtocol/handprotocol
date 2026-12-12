import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIcs, escapeIcsText, foldIcsLine, googleCalendarUrl, icsFileName, icsUtc } from './ics.ts'
import type { BookingResult, Service } from './types.ts'

const SERVICE: Service = {
  key: 'call-30', name: '30-minute call', description: 'Time to talk; a project, through.', durationMin: 30, mode: 'request',
  confirmNote: 'koH confirms every request, usually the same day.', intake: [], needsPhone: false,
}
const RESULT: BookingResult = {
  id: 'bk_42', status: 'requested', serviceKey: 'call-30', startsAt: '2026-12-02T16:00:00.000Z', endsAt: '2026-12-02T16:30:00.000Z',
  timezone: 'America/Chicago', manageUrl: 'https://kohsi.net/manage/abc',
}
const NOW = Date.parse('2026-12-01T12:00:00Z')

test('a requested booking: valid calendar, UTC times, TENTATIVE, says it waits', () => {
  const ics = buildIcs(RESULT, SERVICE, 'koh.lol', { now: NOW })
  assert.ok(ics.endsWith('\r\n'))
  assert.ok(!/[^\r]\n/.test(ics), 'every line ends in CRLF')
  const lines = ics.replace(/\r\n /g, '').split('\r\n')
  assert.equal(lines[0], 'BEGIN:VCALENDAR')
  assert.ok(lines.includes('VERSION:2.0'))
  assert.ok(lines.some((l) => l.startsWith('PRODID:')))
  assert.ok(lines.includes('BEGIN:VEVENT') && lines.includes('END:VEVENT'))
  assert.equal(lines[lines.length - 2], 'END:VCALENDAR')
  assert.ok(lines.includes('UID:booking-bk_42@koh.lol'))
  assert.ok(lines.includes('DTSTAMP:20261201T120000Z'))
  assert.ok(lines.includes('DTSTART:20261202T160000Z'))
  assert.ok(lines.includes('DTEND:20261202T163000Z'))
  assert.ok(lines.includes('STATUS:TENTATIVE'))
  assert.ok(lines.includes('SUMMARY:Requested: 30-minute call with koh.lol (waiting for confirmation)'))
  const description = lines.find((l) => l.startsWith('DESCRIPTION:'))!
  assert.match(description, /This is a request. It is not confirmed yet.\\n/)
  assert.match(description, /Time to talk\\; a project\\, through./)
  assert.ok(lines.includes('URL:https://kohsi.net/manage/abc'))
})

test('the UID is stable for the same booking', () => {
  const a = buildIcs(RESULT, SERVICE, 'koh.lol', { now: NOW })
  const b = buildIcs(RESULT, SERVICE, 'koh.lol', { now: NOW + 99999 })
  const uid = (ics: string) => ics.split('\r\n').find((l) => l.startsWith('UID:'))
  assert.equal(uid(a), uid(b))
})

test('a confirmed booking is CONFIRMED and plainly titled', () => {
  const ics = buildIcs({ ...RESULT, status: 'confirmed' }, SERVICE, 'koh.lol', { now: NOW })
  assert.ok(ics.includes('STATUS:CONFIRMED'))
  assert.ok(ics.includes('SUMMARY:30-minute call with koh.lol\r\n'))
  assert.ok(!ics.includes('not confirmed'))
})

test('escaping and folding', () => {
  assert.equal(escapeIcsText('a\\b;c,d\ne'), 'a\\\\b\\;c\\,d\\ne')
  const long = `DESCRIPTION:${'é'.repeat(100)}`
  const folded = foldIcsLine(long)
  for (const line of folded.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75)
  assert.equal(folded.replace(/\r\n /g, ''), long)
  assert.equal(icsUtc('2026-12-02T16:00:00.000Z'), '20261202T160000Z')
})

test('Google Calendar link and file name', () => {
  const url = new URL(googleCalendarUrl(RESULT, SERVICE, 'koh.lol'))
  assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render')
  assert.equal(url.searchParams.get('action'), 'TEMPLATE')
  assert.equal(url.searchParams.get('dates'), '20261202T160000Z/20261202T163000Z')
  assert.match(url.searchParams.get('text')!, /^Requested: /)
  assert.match(url.searchParams.get('details')!, /Change or cancel: https:\/\/kohsi.net\/manage\/abc/)
  assert.equal(icsFileName(SERVICE, 'koh.lol'), 'koh-lol-30-minute-call.ics')
})
