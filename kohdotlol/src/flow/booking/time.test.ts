import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays,
  addMonths,
  diffDays,
  formatDate,
  formatMonth,
  formatTime,
  groupSlotsByDay,
  localDate,
  monthBounds,
  monthGrid,
  todayIn,
  weekdayOf,
  zoneLabel,
  zoneOffsetMinutes,
  zonedTimeToUtc,
} from './time.ts'
import type { TimeSlot } from './types.ts'

const CHI = 'America/Chicago'

/** A business-day of Chicago slots, built the way Kohsi answers. */
function chicagoDay(date: string, times: string[], minutes = 30): TimeSlot[] {
  return times.map((timeId) => {
    const startsAt = zonedTimeToUtc(date, timeId, CHI)
    return { date, timeId, startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60000).toISOString() }
  })
}

test('zonedTimeToUtc: Chicago winter and summer', () => {
  assert.equal(zonedTimeToUtc('2026-12-02', '10:00', CHI), '2026-12-02T16:00:00.000Z')
  assert.equal(zonedTimeToUtc('2026-07-01', '10:00', CHI), '2026-07-01T15:00:00.000Z')
})

test('DST: the spring-forward day in Chicago', () => {
  // 2026-03-08: clocks go 02:00 CST -> 03:00 CDT.
  assert.equal(zonedTimeToUtc('2026-03-07', '10:00', CHI), '2026-03-07T16:00:00.000Z')
  assert.equal(zonedTimeToUtc('2026-03-08', '10:00', CHI), '2026-03-08T15:00:00.000Z')
  // 02:30 does not exist that night: it moves forward, as clocks do (03:30 CDT).
  assert.equal(zonedTimeToUtc('2026-03-08', '02:30', CHI), '2026-03-08T08:30:00.000Z')
  assert.equal(zoneOffsetMinutes('2026-03-08T07:59:00Z', CHI), -360)
  assert.equal(zoneOffsetMinutes('2026-03-08T08:00:00Z', CHI), -300)
  assert.equal(zoneLabel(CHI, '2026-03-07T16:00:00Z').short, 'CST')
  assert.equal(zoneLabel(CHI, '2026-03-08T15:00:00Z').short, 'CDT')
})

test('DST: the fall-back day in Chicago keeps hours straight', () => {
  // 2026-11-01: 02:00 CDT -> 01:00 CST.
  assert.equal(zonedTimeToUtc('2026-11-01', '10:00', CHI), '2026-11-01T16:00:00.000Z')
  assert.equal(zonedTimeToUtc('2026-10-31', '10:00', CHI), '2026-10-31T15:00:00.000Z')
})

test('DST mismatch: a Chicago slot seen from London in the weeks the US has changed and the UK has not', () => {
  const [slot] = chicagoDay('2026-03-09', ['10:00'])
  assert.equal(slot.startsAt, '2026-03-09T15:00:00.000Z')
  assert.equal(formatTime(slot.startsAt, 'Europe/London'), '3:00 PM')
  // A week before the US change, the same wall time is an hour later in London.
  const [before] = chicagoDay('2026-03-02', ['10:00'])
  assert.equal(formatTime(before.startsAt, 'Europe/London'), '4:00 PM')
})

test('far-east visitor: a whole Chicago day lands on the next local date', () => {
  const slots = chicagoDay('2026-12-02', ['10:00', '16:30'])
  const byDay = groupSlotsByDay(slots, 'Pacific/Kiritimati') // UTC+14
  assert.deepEqual(Object.keys(byDay), ['2026-12-03'])
  assert.equal(formatTime(byDay['2026-12-03'][0].startsAt, 'Pacific/Kiritimati'), '6:00 AM')
  // The slot still carries the business date and time id for sending.
  assert.equal(byDay['2026-12-03'][0].date, '2026-12-02')
  assert.equal(byDay['2026-12-03'][0].timeId, '10:00')
})

test('a visitor where one business day straddles two local dates', () => {
  // Karachi is UTC+5: 10:00 to 17:00 Chicago is 21:00 to 04:00 there.
  const slots = chicagoDay('2026-12-02', ['10:00', '12:30', '13:00', '16:30'])
  const byDay = groupSlotsByDay(slots, 'Asia/Karachi')
  assert.deepEqual(Object.keys(byDay).sort(), ['2026-12-02', '2026-12-03'])
  assert.deepEqual(byDay['2026-12-02'].map((s) => s.timeId), ['10:00', '12:30'])
  assert.deepEqual(byDay['2026-12-03'].map((s) => s.timeId), ['13:00', '16:30'])
  assert.ok(byDay['2026-12-03'].every((s) => s.date === '2026-12-02'))
})

test('far-west visitor: same local date, earlier clock', () => {
  const slots = chicagoDay('2026-12-02', ['10:00', '16:30'])
  for (const zone of ['Pacific/Honolulu', 'Pacific/Pago_Pago']) {
    const byDay = groupSlotsByDay(slots, zone)
    assert.deepEqual(Object.keys(byDay), ['2026-12-02'], zone)
  }
  assert.equal(formatTime(slots[0].startsAt, 'Pacific/Honolulu'), '6:00 AM')
  assert.equal(formatTime(slots[0].startsAt, 'Pacific/Pago_Pago'), '5:00 AM')
})

test('grouping sorts each day by start', () => {
  const slots = [...chicagoDay('2026-12-02', ['15:00']), ...chicagoDay('2026-12-02', ['10:00'])]
  const byDay = groupSlotsByDay(slots, CHI)
  assert.deepEqual(byDay['2026-12-02'].map((s) => s.timeId), ['10:00', '15:00'])
})

test('localDate and todayIn around midnight UTC', () => {
  assert.equal(localDate('2026-12-02T05:30:00Z', CHI), '2026-12-01')
  assert.equal(localDate('2026-12-02T05:30:00Z', 'Asia/Tokyo'), '2026-12-02')
  assert.equal(todayIn('Pacific/Kiritimati', Date.parse('2026-12-01T12:00:00Z')), '2026-12-02')
})

test('date and month maths', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('2026-03-08', 1), '2026-03-09') // a DST day is still one day
  assert.equal(diffDays('2026-12-01', '2027-01-01'), 31)
  assert.equal(addMonths('2026-12', 1), '2027-01')
  assert.equal(addMonths('2026-01', -1), '2025-12')
  assert.deepEqual(monthBounds('2028-02'), { from: '2028-02-01', to: '2028-02-29' })
  assert.equal(weekdayOf('2026-12-01'), 2) // a Tuesday
  const grid = monthGrid('2026-12')
  assert.equal(grid[0][2], '2026-12-01')
  assert.equal(grid[0][1], null)
  assert.ok(grid.every((week) => week.length === 7))
  assert.equal(grid.flat().filter(Boolean).length, 31)
  assert.equal(monthGrid('2026-12', 1)[0][1], '2026-12-01')
})

test('readable labels', () => {
  assert.equal(formatDate('2026-12-02'), 'Wednesday, December 2')
  assert.equal(formatMonth('2026-12'), 'December 2026')
  const chi = zoneLabel(CHI, '2026-12-02T16:00:00Z')
  assert.equal(chi.name, 'Central Time')
  assert.equal(chi.city, 'Chicago')
  assert.equal(zoneLabel('Asia/Karachi', '2026-12-02T16:00:00Z').name.length > 0, true)
  assert.equal(zoneLabel('UTC').name, 'UTC')
})
