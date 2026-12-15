#!/usr/bin/env node
// Clock maths for the nightly job. Cron on the server runs in UTC; the days of the archive are
// Austin days (America/Chicago). The job is meant to start at 00:20 in Austin, just after a day
// ends, and keep that finished day ("yesterday").
//
//   node server/schedule.mjs yesterday     -> the Austin day that just ended (YYYY-MM-DD)
//   node server/schedule.mjs today         -> the Austin day now
//   node server/schedule.mjs cron          -> the UTC cron line for 00:20 Austin standard time
import { fileURLToPath } from 'node:url';
import { chicagoDate, ZONE } from '../public/js/days.js';

export const LOCAL = { h: 0, m: 20 }; // 00:20 in Austin

const prevDay = day => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10); };

// The minutes east of UTC that `zone` is at `date` (Chicago: -360 in winter, -300 in summer).
export function offsetMinutes(date, zone = ZONE){
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(date).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)]));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round((asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}

// The UTC hour and minute of local h:m in `zone` on the day of `date`.
export function utcFor({ h, m } = LOCAL, date = new Date(), zone = ZONE){
  const mins = ((h * 60 + m - offsetMinutes(date, zone)) % 1440 + 1440) % 1440;
  return { h: Math.floor(mins / 60), m: mins % 60 };
}

// A fixed UTC cron time, read in Austin on a given date: 06:20 UTC is 00:20 in winter (CST) and
// 01:20 in summer (CDT). Either way it is after midnight, so "yesterday" is the day that ended.
export function localFor({ h, m }, date = new Date(), zone = ZONE){
  const mins = ((h * 60 + m + offsetMinutes(date, zone)) % 1440 + 1440) % 1440;
  return { h: Math.floor(mins / 60), m: mins % 60 };
}

// The cron line: 00:20 Austin standard time (January), written in UTC.
export function cronLine(cmd, { local = LOCAL, user = 'root' } = {}){
  const { h, m } = utcFor(local, new Date(Date.UTC(2026, 0, 15, 12)));
  return `${m} ${h} * * * ${user} ${cmd}`;
}

// The days a run at `now` works on.
export function nightDays(now = new Date()){
  const today = chicagoDate(now);
  return { today, yesterday: prevDay(today) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const what = process.argv[2];
  if (what === 'today' || what === 'yesterday') console.log(nightDays()[what]);
  else if (what === 'cron') console.log(cronLine(process.argv[3] || '/opt/hand-art/bin/hand-art-nightly'));
  else { console.error('usage: schedule.mjs today|yesterday|cron [command]'); process.exit(2); }
}
