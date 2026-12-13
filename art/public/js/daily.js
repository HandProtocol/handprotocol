// The daily pieces page: one tile per kept day, newest first. A tile shows the day's thumbnail
// when the daily run made one, else a quick draft painted here from that day's snapshot, only
// once the tile scrolls near (one at a time, so the page stays responsive).
import { createPainter, fontsReady } from './paint.js';
import { cleanIndex, dayLabel, snapshotPath, thumbPath, chicagoDate } from './days.js';
import { formatHash, fmt } from './state.js';

const $ = id => document.getElementById(id);
const list = $('days'), status = $('daily-status');

const TW = 480, TH = 312; // the tile canvas: 2400x1560 scaled down

function tile(e, today){
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.className = 'day';
  a.href = '/' + formatHash({ day: e.date, seed: e.seed });
  const label = dayLabel(e.date);
  a.setAttribute('aria-label', `${e.date === today ? "Today's piece, " : ''}${label}: ${fmt(e.lines)} lines in ${fmt(e.folders)} folders, commit ${e.commit}. Open it.`);
  const fig = document.createElement('div');
  fig.className = 'sheet';
  if (e.thumb){
    const img = document.createElement('img');
    img.src = thumbPath(e.date); img.alt = ''; img.width = 640; img.height = 416;
    img.loading = 'lazy'; img.decoding = 'async';
    // A thumbnail that will not load falls back to a draft painted here.
    img.addEventListener('error', () => { img.remove(); draftInto(fig, e); }, { once: true });
    fig.append(img);
  } else draftInto(fig, e);
  const cap = document.createElement('p');
  cap.className = 'day-cap';
  const b = document.createElement('b'); b.textContent = e.date === today ? `Today, ${label}` : label;
  const sm = document.createElement('small'); sm.textContent = `${fmt(e.lines)} lines in ${fmt(e.folders)} folders · commit ${e.commit.slice(0, 7)}`;
  cap.append(b, sm);
  a.append(fig, cap);
  li.append(a);
  return li;
}

// ---------- drafts, painted lazily and one at a time ----------
const queue = [];
let busy = false, big = null;
const io = 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => {
    for (const en of entries) if (en.isIntersecting){ io.unobserve(en.target); queue.push(en.target); }
    pump();
  }, { rootMargin: '300px 0px' })
  : null;

function draftInto(fig, e){
  const c = document.createElement('canvas');
  c.width = TW; c.height = TH;
  c.setAttribute('aria-hidden', 'true');
  fig.append(c);
  fig.classList.add('wet');
  fig._day = e;
  if (io) io.observe(fig); else { queue.push(fig); pump(); }
}

const frame = () => new Promise(r => requestAnimationFrame(r));
async function pump(){
  if (busy) return;
  busy = true;
  try {
    while (queue.length){
      const fig = queue.shift(), e = fig._day;
      try {
        const res = await fetch(snapshotPath(e.date));
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        big ||= document.createElement('canvas');
        const painter = createPainter(big, data);
        const gen = painter.paint(e.seed, { quality: 'draft' });
        // Paint in slices of about 12ms.
        for (;;){
          const t = performance.now();
          let r;
          do r = gen.next(); while (!r.done && performance.now() - t < 12);
          if (r.done) break;
          await frame();
        }
        const g = fig.querySelector('canvas').getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(big, 0, 0, TW, TH);
      } catch (err) {
        console.warn('daily piece', e.date, err);
      }
      fig.classList.remove('wet');
    }
  } finally { busy = false; }
}

async function main(){
  // A 404 is an archive not started yet; any other failure is said as one.
  const res = await fetch('/data/archive/index.json');
  if (!res.ok && res.status !== 404) throw new Error('archive index ' + res.status);
  const index = res.ok ? cleanIndex(await res.json()) : { days: [] };
  if (!index.days.length){
    status.textContent = 'No daily pieces yet.';
    return;
  }
  await fontsReady();
  const today = chicagoDate();
  status.textContent = '';
  list.replaceChildren(...index.days.map(e => tile(e, today)));
}

main().catch(err => { console.error(err); status.textContent = 'The pieces would not load. Try reloading.'; });

const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))){
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker', e)));
}
