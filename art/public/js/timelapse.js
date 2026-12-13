// The timelapse player on the Daily page: every kept day, oldest first, painted as a quick draft in
// one fixed layout (a fixed seed and today's sizes, so the pools grow where they stand), with the
// date and that day's focus. Play, pause, scrub, 1x/2x/4x (1x is about 8 days a second). With
// reduced motion there is no playing, only the slider.
import { createPainter } from './paint.js';
import { frameOptions, frameAt } from './progress.js';
import { dayLabel, snapshotPath, chicagoDate } from './days.js';
import { focusNote, DEFAULT_SEED } from './state.js';

const $ = id => document.getElementById(id);
const AHEAD = 32, PARALLEL = 6;

export function initTimelapse({ days, data, reduce }){
  const canvas = $('lapse'), btn = $('lapse-play'), scrub = $('lapse-scrub'), speedEl = $('lapse-speed');
  const dateEl = $('lapse-date'), noteEl = $('lapse-note'), status = $('lapse-status'), motion = $('lapse-motion');
  const frames = days.map(e => e.date).sort();
  const entryOf = new Map(days.map(e => [e.date, e]));
  const last = frames.length - 1;
  if (last < 0) return;
  const nameOf = Object.fromEntries((data.projects || []).map(p => [p.slug, p.name]));
  const painter = createPainter(canvas, data, { scale: 0.5, cachePaper: true });
  const ready = new Map(), pending = new Map();
  let shown = -1, want = last, playing = false, speed = 1, raf = 0, clock = null, from = 0;
  scrub.max = String(last); scrub.value = String(last);

  // ---------- loading: a few days at a time, ahead of the playhead ----------
  let inFlight = 0;
  const queue = [];
  function load(i){
    const date = frames[i];
    if (ready.has(date) || pending.has(date)) return;
    pending.set(date, true);
    queue.push(i); pump();
  }
  function pump(){
    while (inFlight < PARALLEL && queue.length){
      const i = queue.shift(), date = frames[i];
      inFlight++;
      fetch(snapshotPath(date, entryOf.get(date)))
        .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
        .then(snap => ready.set(date, frameOptions(snap, { today: date === chicagoDate() })))
        .catch(err => { console.warn('timelapse', date, err); ready.set(date, null); }) // a missing day is skipped
        .finally(() => { inFlight--; pending.delete(date); pump(); if (!playing && want === i) paintFrame(i); });
    }
  }
  const prefetch = (i, n = AHEAD) => { for (let k = i; k <= Math.min(last, i + n); k++) load(k); };

  // ---------- painting ----------
  function paintFrame(i){
    const date = frames[i], opts = ready.get(date);
    if (opts === undefined){ load(i); return false; }
    shown = i; scrub.value = String(i);
    dateEl.textContent = dayLabel(date);
    if (opts){
      for (const _ of painter.paint(DEFAULT_SEED, opts));
      noteEl.textContent = focusNote(date, opts.day?.projects, nameOf, { today: opts.today }).replace(/^(Today|On [^:]+): /, '');
    } else noteEl.textContent = 'This day was not kept.';
    scrub.setAttribute('aria-valuetext', dayLabel(date));
    if (!playing) announce();
    return true;
  }
  // Said once the playhead rests, not at every frame.
  function announce(){
    if (shown < 0) return;
    const t = `${dayLabel(frames[shown])}. ${noteEl.textContent}`;
    canvas.setAttribute('aria-label', `The timelapse at ${t}`);
    status.textContent = t;
  }

  // ---------- playing ----------
  function tick(now){
    raf = 0;
    if (!playing) return;
    if (!clock) clock = { t0: now, from, at: now };
    const i = frameAt(clock.from, now - clock.t0, speed, last);
    if (i !== shown){
      if (ready.has(frames[i])){ paintFrame(i); prefetch(i + 1); }
      else { clock.t0 += now - clock.at; prefetch(i); } // wait for the day to arrive: hold the clock
    }
    clock.at = now;
    if (shown >= last){ stop(); return; }
    raf = requestAnimationFrame(tick);
  }
  function start(){
    if (reduce.matches || playing) return;
    from = shown >= last || shown < 0 ? 0 : shown; // from the end, start again at the first day
    if (from === 0) shown = -1;
    playing = true; clock = null;
    btn.textContent = 'Pause'; btn.setAttribute('aria-pressed', 'true');
    status.textContent = 'Playing the timelapse.';
    prefetch(from);
    raf = requestAnimationFrame(tick);
  }
  function stop(label = 'Play the timelapse'){
    playing = false; clock = null;
    if (raf) cancelAnimationFrame(raf), raf = 0;
    btn.textContent = shown >= last ? 'Play again' : label;
    btn.setAttribute('aria-pressed', 'false');
    announce();
  }

  btn.addEventListener('click', () => (playing ? stop('Play') : start()));
  let scrubRaf = 0;
  scrub.addEventListener('input', () => {
    want = Number(scrub.value);
    if (playing){ from = want; clock = null; paintFrame(want); prefetch(want); return; }
    if (scrubRaf) return;
    scrubRaf = requestAnimationFrame(() => { scrubRaf = 0; prefetch(Math.max(0, want - 4), 8); paintFrame(want); });
  });
  speedEl.addEventListener('click', e => {
    const b = e.target.closest('button[data-speed]');
    if (!b) return;
    speed = Number(b.dataset.speed);
    for (const x of speedEl.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    if (playing){ from = Math.max(0, shown); clock = null; } // carry on from here at the new speed
  });

  function motionPrefs(){
    btn.hidden = speedEl.hidden = reduce.matches;
    motion.hidden = !reduce.matches;
    if (reduce.matches && playing) stop();
  }
  reduce.addEventListener('change', motionPrefs);
  motionPrefs();

  // The first frame shown is today; the rest load once the player is played or scrubbed.
  want = last; load(last);
  prefetch(0, 12);
}
