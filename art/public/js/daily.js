// The daily pieces page: the film of the timelapse when there is one, the progress strip (where the
// work went, day by day), the timelapse player, then one tile per kept day, newest first. A tile
// shows the day's thumbnail when the daily run made one, else a quick draft painted here from that
// day's snapshot, only once the tile scrolls near (one at a time, so the page stays responsive).
import { createPainter, fontsReady } from './paint.js';
import { cleanIndex, dayLabel, snapshotPath, thumbPath, chicagoDate } from './days.js';
import { formatHash, fmt, plural } from './state.js';
import { initFocus } from './focus.js';
import { initTimelapse } from './timelapse.js';

const VIDEO = '/video/timelapse.mp4', POSTER = '/video/timelapse-poster.jpg', VERTICAL = '/video/timelapse-vertical.mp4', VPOSTER = '/video/timelapse-vertical-poster.jpg';
// A phone held upright gets the vertical cut, painted on a portrait sheet so the names can be read.
const upright = matchMedia('(orientation: portrait) and (max-width: 600px)');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

const $ = id => document.getElementById(id);
const list = $('days'), status = $('daily-status');

const TW = 480, TH = 312; // the tile canvas: 2400x1560 scaled down
const PAGE = 30; // tiles shown at first, and added per press of "Show earlier days"

function tile(e, today){
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.className = 'day';
  a.href = '/' + formatHash({ day: e.date, seed: e.seed });
  const label = dayLabel(e.date);
  const count = plural(e.projects ?? e.folders, e.projects !== undefined ? 'project' : 'folder');
  a.setAttribute('aria-label', `${e.date === today ? "Today's piece, " : ''}${label}: ${fmt(e.lines)} lines in ${count}, commit ${e.commit}. Open it.`);
  const fig = document.createElement('div');
  fig.className = 'sheet';
  if (e.thumb){
    const img = document.createElement('img');
    img.src = thumbPath(e.date, e); img.alt = ''; img.width = 640; img.height = 416;
    img.loading = 'lazy'; img.decoding = 'async';
    // A thumbnail that will not load falls back to a draft painted here.
    img.addEventListener('error', () => { img.remove(); draftInto(fig, e); }, { once: true });
    fig.append(img);
  } else draftInto(fig, e);
  const cap = document.createElement('p');
  cap.className = 'day-cap';
  const b = document.createElement('b'); b.textContent = e.date === today ? `Today, ${label}` : label;
  const sm = document.createElement('small'); sm.textContent = `${fmt(e.lines)} lines in ${count} · commit ${e.commit.slice(0, 7)}`;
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
        const res = await fetch(snapshotPath(e.date, e));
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

// The film shows only once the video agent has made one (a HEAD request finds it).
async function film(){
  if (navigator.onLine === false) return; // offline: no film, and no failed request in the console
  try {
    const want = upright.matches ? VERTICAL : VIDEO;
    let res = await fetch(want, { method: 'HEAD' });
    let src = want;
    if ((!res.ok || !/video/.test(res.headers.get('content-type') || '')) && want !== VIDEO){ res = await fetch(VIDEO, { method: 'HEAD' }); src = VIDEO; }
    if (!res.ok || !/video/.test(res.headers.get('content-type') || '')) return;
    const v = $('film-video');
    v.poster = src === VIDEO ? POSTER : VPOSTER; v.src = src;
    if (src === VERTICAL){ v.width = 1080; v.height = 1920; v.classList.add('upright'); }
    const dl = $('film-download');
    dl.href = src; dl.download = src === VIDEO ? 'hand-in-watercolour-timelapse.mp4' : 'hand-in-watercolour-timelapse-vertical.mp4';
    $('film').hidden = false;
  } catch { /* offline: no film */ }
}

// The player paints once it scrolls near, so the page opens without the cost of a painting.
function whenNear(el, fn){
  if (!('IntersectionObserver' in window)) return fn();
  const o = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)){ o.disconnect(); fn(); } }, { rootMargin: '400px 0px' });
  o.observe(el);
}

async function main(){
  film();
  // A 404 is an archive not started yet; any other failure is said as one.
  const [res, dataRes] = await Promise.all([fetch('/data/archive/index.json'), fetch('/data/repo.json').catch(() => null)]);
  if (!res.ok && res.status !== 404) throw new Error('archive index ' + res.status);
  const index = res.ok ? cleanIndex(await res.json()) : { days: [] };
  if (!index.days.length){
    status.textContent = 'No daily pieces yet.';
    for (const el of document.querySelectorAll('.focus, .lapse')) el.hidden = true;
    return;
  }
  await fontsReady();
  const today = chicagoDate();
  status.textContent = '';
  const data = dataRes?.ok ? await dataRes.json() : null;
  if (data){
    try { initFocus({ days: index.days, data }); } catch (err){ console.error('strip', err); }
    whenNear(document.querySelector('.lapse'), () => { try { initTimelapse({ days: index.days, data, reduce }); } catch (err){ console.error('timelapse', err); } });
  } else for (const el of document.querySelectorAll('.focus, .lapse')) el.hidden = true;
  // A month of tiles at a time: the archive goes back years, and every tile paints as it scrolls in.
  let shown = 0;
  const more = $('days-more');
  const next = () => {
    const add = index.days.slice(shown, shown + PAGE);
    list.append(...add.map(e => tile(e, today)));
    shown += add.length;
    more.hidden = shown >= index.days.length;
    more.textContent = `Show ${Math.min(PAGE, index.days.length - shown)} earlier days`;
  };
  more.addEventListener('click', next);
  list.replaceChildren();
  next();
}

main().catch(err => { console.error(err); status.textContent = 'The pieces would not load. Try reloading.'; });

const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))){
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker', e)));
}
