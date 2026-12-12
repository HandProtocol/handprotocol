import { createPainter, fontsReady, makeRng, W, H } from './paint.js';
import { parseHash, formatHash, monthName, fmt, linesFor, firstPaintedIndex, joinsFor, topLangs, ariaLabel } from './state.js';

const STEP_MS = 600;

const $ = id => document.getElementById(id);
const cv = $('art'), ov = $('overlay'), octx = ov.getContext('2d');
const statusEl = $('status'), captionEl = $('caption-line'), toastEl = $('toast');
const btnRepaint = $('repaint'), btnShare = $('share'), btnSave = $('save'), btnPlay = $('play');
const slider = $('month'), monthOut = $('month-out'), keyEl = $('key');
const card = $('card'), cardTitle = $('card-title'), cardBody = $('card-body'), cardSwatch = $('card-swatch'), cardClose = $('card-close');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

let data, keys, painter, bufPainter, buf;
let state = { seed: 0, month: null };
let run = 0, playing = false, painting = false;
let layout = [];
let hoverName = null, cardName = null, cardTrigger = null;
const rows = new Map();

// The status line is for screen readers; the caption under the sheet shows the same while painting.
const say = (t, caption = t) => { statusEl.textContent = t; captionEl.textContent = caption; };
let toastTimer;
const toast = t => { toastEl.textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.textContent = ''; }, 4000); };

function setBusy(on){
  painting = on;
  btnSave.disabled = on;
  document.documentElement.dataset.state = on ? 'painting' : 'dry';
}

// Run a painting generator in small slices so the page stays responsive.
function drive(gen, mine, budget, onYield){
  return new Promise(done => {
    const step = () => {
      if (mine !== run){ gen.return(); return done(false); } // closing the generator resets the context
      const t = performance.now();
      while (performance.now() - t < budget){
        const r = gen.next();
        if (r.done) return done(true);
        if (r.value && onYield) onYield(r.value);
      }
      requestAnimationFrame(step);
    };
    step();
  });
}

function syncHash(){
  const h = formatHash(state);
  if (location.hash !== h) history.replaceState(null, '', h);
}

function syncMonthUI(){
  const i = keys.indexOf(state.month);
  slider.value = String(i);
  const name = monthName(state.month);
  monthOut.textContent = i === keys.length - 1 ? name + ' (today)' : name;
  $('caption-title').textContent = i === keys.length - 1 ? 'The HAND code, today' : `The HAND code, as it was in ${name}`;
  slider.setAttribute('aria-valuetext', name);
  cv.setAttribute('aria-label', ariaLabel(data, state.month));
  const max = Math.max(...data.folders.map(f => f.lines));
  for (const f of data.folders){
    const r = rows.get(f.name), lines = linesFor(data, f, state.month);
    r.lines.textContent = lines > 0 ? fmt(lines) : 'not yet';
    r.bar.style.width = (lines / max * 100).toFixed(2) + '%';
    r.el.classList.toggle('absent', lines <= 0);
  }
}

// Copy the off-screen painting onto the visible canvas, whatever state a cancelled paint left there.
function blit(){
  const c = cv.getContext('2d');
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.drawImage(buf, 0, 0);
  c.restore();
}

function dryCaption(){
  const date = dateText(data.generatedAt);
  return `Pigment on paper, painted from commit ${data.commit} on ${date}. Seed ${state.seed}.`;
}

// Paint the current seed and month. Progressive shows the brush at work;
// otherwise it paints off screen and shows the dry result at once.
async function paintNow({ progressive = !reduce.matches } = {}){
  const mine = ++run;
  layout = []; // taps wait for the new composition
  setBusy(true); syncHash(); syncMonthUI(); closeCard(false); drawRings();
  const opts = { asOf: state.month, quality: 'full' };
  let done;
  if (progressive){
    done = await drive(painter.paint(state.seed, opts), mine, 14, v => { if (v.status) say(v.status); });
    if (done) layout = painter.lastLayout;
  } else {
    say('Painting…');
    done = await drive(bufPainter.paint(state.seed, opts), mine, 40);
    if (done){ blit(); layout = bufPainter.lastLayout; }
  }
  if (!done) return false;
  setBusy(false);
  const when = monthName(state.month);
  say(layout.length ? `Dry. Seed ${state.seed}, ${when}.` : `${when}: none of today's code had been written yet. The swatch along the bottom is that month's commits.`,
    layout.length ? dryCaption() : `None of today's code had been written yet in ${when}; the swatch along the bottom is that month's commits.`);
  drawRings();
  return true;
}

// One quick draft frame for time playback and slider scrubbing.
function paintDraft(){
  const g = bufPainter.paint(state.seed, { asOf: state.month, quality: 'draft' });
  for (const _ of g);
  blit();
  layout = bufPainter.lastLayout;
  const total = layout.reduce((s, p) => s + p.lines, 0);
  say(layout.length ? `${monthName(state.month)}: ${layout.length} folders, ${fmt(total)} lines.` : `${monthName(state.month)}: no code painted yet.`);
  drawRings();
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function play(){
  if (playing){ stopPlay(); return; }
  if (reduce.matches) return;
  playing = true;
  const mine = ++run;
  btnPlay.textContent = 'Pause'; btnPlay.setAttribute('aria-pressed', 'true');
  closeCard(false); setBusy(true);
  let i = keys.indexOf(state.month);
  if (i >= keys.length - 1) i = firstPaintedIndex(data);
  for (; i < keys.length; i++){
    if (!playing || mine !== run) break;
    const t0 = performance.now();
    state.month = keys[i]; syncMonthUI(); syncHash();
    paintDraft();
    await wait(Math.max(0, STEP_MS - (performance.now() - t0)));
  }
  if (mine !== run || !playing) return; // something else took over the brush, or the slider stopped play
  stopPlay(false);
  paintNow();
}

function stopPlay(repaint = true){
  if (!playing) return;
  playing = false;
  btnPlay.textContent = 'Watch it grow'; btnPlay.setAttribute('aria-pressed', 'false');
  if (repaint) paintNow();
}

// ---------- pencil rings on the overlay ----------
function ring(name, strong){
  const it = layout.find(p => p.name === name);
  if (!it) return;
  let h = 0; for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const R = makeRng(h >>> 0);
  const rad = it.r * 1.08 + 18;
  octx.save();
  octx.lineCap = 'round'; octx.lineJoin = 'round';
  for (let pass = 0; pass < (strong ? 3 : 2); pass++){
    octx.beginPath();
    const start = R.rnd() * Math.PI * 2, turn = Math.PI * 2 * (1.06 + R.rnd() * .05);
    for (let s = 0; s <= 90; s++){
      const a = start + turn * s / 90, wob = 1 + Math.sin(a * 3 + pass) * .015 + (R.rnd() - .5) * .012;
      const x = it.x + Math.cos(a) * rad * wob, y = it.y + Math.sin(a) * rad * wob * .97;
      s ? octx.lineTo(x, y) : octx.moveTo(x, y);
    }
    octx.strokeStyle = `rgba(48,44,40,${strong ? .55 : .42})`;
    octx.lineWidth = 3.2 - pass * .6;
    octx.stroke();
  }
  octx.restore();
}
function drawRings(){
  octx.clearRect(0, 0, W, H);
  if (painting && !playing) return;
  if (cardName) ring(cardName, true);
  if (hoverName && hoverName !== cardName) ring(hoverName, false);
  for (const [n, r] of rows) r.el.classList.toggle('on', n === hoverName || n === cardName);
}
function setHover(name){ if (hoverName === name) return; hoverName = name; drawRings(); }

// ---------- hit testing ----------
function toCanvas(e){
  const b = cv.getBoundingClientRect();
  return { x: (e.clientX - b.left) / b.width * W, y: (e.clientY - b.top) / b.height * H };
}
function hit(p){
  let best = null, bs = Infinity;
  for (const it of layout){
    const d = Math.hypot(it.x - p.x, it.y - p.y) / it.r;
    if (d < 1.05 && d < bs){ bs = d; best = it; }
  }
  return best;
}

// ---------- the card ----------
function addRow(dt, dd){
  const a = document.createElement('dt'); a.textContent = dt;
  const b = document.createElement('dd'); b.textContent = dd;
  cardBody.append(a, b);
}
function openCard(name, trigger, fromKey = false){
  const f = data.folders.find(x => x.name === name);
  if (!f) return;
  cardName = name; cardTrigger = trigger || null;
  cardTitle.textContent = f.name;
  cardSwatch.style.setProperty('--c', f.color);
  cardBody.replaceChildren();
  const now = linesFor(data, f, state.month), latest = state.month === keys[keys.length - 1];
  addRow('Pigment', f.pigment);
  addRow('Lines', now > 0 ? fmt(now) + (latest ? '' : ` in ${monthName(state.month, { short: true })} (${fmt(f.lines)} today)`) : `none yet in ${monthName(state.month)} (${fmt(f.lines)} today)`);
  addRow('Files', fmt(f.files));
  const langs = topLangs(f);
  if (langs.length) addRow('Languages', langs.map(l => `${l.ext} ${l.share}%`).join(', '));
  const joins = joinsFor(data, f.name);
  addRow('Joined to', joins.length ? joins.slice(0, 6).map(j => j.name).join(', ') + (joins.length > 6 ? ` and ${joins.length - 6} more` : '') : 'no other folder');
  if (f.memberCount) addRow('Holds', `${f.memberCount} ${/private/.test(f.name) ? 'private' : 'small'} folders, painted as one pool`);
  if (!f.code || !f.code.length) addRow('Writing', 'left as plain wash');
  card.hidden = false;
  // On a phone the key sits far below the sheet: bring the painting into view so the ring shows.
  if (fromKey && matchMedia('(max-width: 719px)').matches) $('stage').scrollIntoView({ block: 'start', behavior: reduce.matches ? 'auto' : 'smooth' });
  placeCard(name);
  drawRings();
  cardClose.focus({ preventScroll: true });
}
function placeCard(name){
  const it = layout.find(p => p.name === name);
  const stage = $('stage').getBoundingClientRect(), b = cv.getBoundingClientRect();
  const s = b.width / W, cw = card.offsetWidth, ch = card.offsetHeight;
  let x = 16, y = 16;
  if (it){
    const px = it.x * s, py = it.y * s, pr = it.r * s;
    x = px + pr + 14 + cw <= stage.width ? px + pr + 14 : px - pr - 14 - cw;
    if (x < 8) x = Math.min(Math.max(8, px - cw / 2), stage.width - cw - 8);
    y = Math.min(Math.max(8, py - ch / 2), Math.max(8, b.height - ch - 8));
  }
  card.style.setProperty('--x', Math.round(x) + 'px');
  card.style.setProperty('--y', Math.round(y) + 'px');
}
function closeCard(restoreFocus = true){
  if (card.hidden) return;
  card.hidden = true; cardName = null;
  drawRings();
  if (restoreFocus && cardTrigger && document.contains(cardTrigger)) cardTrigger.focus({ preventScroll: true });
  cardTrigger = null;
}

// ---------- the colour map ----------
function buildKey(){
  keyEl.replaceChildren();
  for (const f of data.folders){
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'row';
    b.style.setProperty('--c', f.color);
    const sw = document.createElement('span'); sw.className = 'swatch'; sw.setAttribute('aria-hidden', 'true'); sw.style.setProperty('--c', f.color);
    const name = document.createElement('span'); name.className = 'name'; name.textContent = f.name;
    const pig = document.createElement('span'); pig.className = 'pig'; pig.textContent = f.pigment;
    const lines = document.createElement('span'); lines.className = 'lines';
    const bar = document.createElement('span'); bar.className = 'bar'; bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('i'); bar.append(fill);
    b.append(sw, name, pig, lines, bar);
    b.addEventListener('pointerenter', () => setHover(f.name));
    b.addEventListener('pointerleave', () => setHover(null));
    b.addEventListener('focus', () => setHover(f.name));
    b.addEventListener('blur', () => setHover(null));
    b.addEventListener('click', () => { cardName === f.name ? closeCard() : openCard(f.name, b, true); });
    li.append(b); keyEl.append(li);
    rows.set(f.name, { el: b, lines, bar: fill });
  }
}

// ---------- wiring ----------
function dateText(s){
  const d = new Date(s + 'T12:00:00Z');
  return isNaN(d) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function header(){
  const t = data.totals;
  $('totals').textContent = `${fmt(t.lines)} lines of code across ${fmt(t.folders)} folders and ${fmt(t.commits)} commits, painted from the main branch.`;
}

function motionPrefs(){
  btnPlay.disabled = reduce.matches;
  $('motion-note').hidden = !reduce.matches;
  if (reduce.matches) stopPlay();
}

let scrubRaf = 0;
function wire(){
  btnRepaint.addEventListener('click', () => { stopPlay(false); state.seed = (Math.random() * 1e6) | 0; paintNow(); });
  btnPlay.addEventListener('click', play);
  btnSave.addEventListener('click', () => {
    cv.toBlob(blob => {
      if (!blob){ toast('Could not make the image'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `hand-watercolour-${data.commit}-${state.seed}.png`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Image saved');
    }, 'image/png');
  });
  btnShare.addEventListener('click', async () => {
    syncHash();
    const url = location.href;
    if (navigator.share){
      try { await navigator.share({ title: 'HAND, in watercolour', text: 'The HAND code, painted in watercolour.', url }); return; }
      catch (e){ if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Link copied'); }
    catch { toast('Copy this link: ' + url); }
  });
  slider.addEventListener('input', () => {
    stopPlay(false);
    state.month = keys[Number(slider.value)];
    syncMonthUI();
    if (reduce.matches || scrubRaf) return;
    scrubRaf = requestAnimationFrame(() => { scrubRaf = 0; run++; setBusy(true); closeCard(false); paintDraft(); });
  });
  slider.addEventListener('change', () => {
    if (scrubRaf){ cancelAnimationFrame(scrubRaf); scrubRaf = 0; }
    state.month = keys[Number(slider.value)]; paintNow();
  });

  const busy = () => painting && !playing; // mid-paint, the old composition no longer matches the sheet
  cv.addEventListener('pointermove', e => { if (busy()) return; const it = hit(toCanvas(e)); cv.classList.toggle('over', !!it); if (e.pointerType === 'mouse') setHover(it ? it.name : null); });
  cv.addEventListener('pointerleave', () => { cv.classList.remove('over'); setHover(null); });
  cv.addEventListener('click', e => {
    if (busy()) return;
    const it = hit(toCanvas(e));
    // A card opened from the sheet hands focus back to that pool's row in the key when it closes.
    if (it) openCard(it.name, rows.get(it.name)?.el); else closeCard(false);
  });
  const big = $('big'), bigCv = $('big-art');
  $('larger').addEventListener('click', () => {
    bigCv.width = cv.width; bigCv.height = cv.height;
    bigCv.getContext('2d').drawImage(cv, 0, 0);
    big.showModal();
  });
  $('big-close').addEventListener('click', () => big.close());
  big.addEventListener('close', () => { bigCv.width = bigCv.height = 1; $('larger').focus({ preventScroll: true }); });
  cardClose.addEventListener('click', () => closeCard());
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !card.hidden){ e.preventDefault(); closeCard(); } });
  document.addEventListener('pointerdown', e => {
    if (card.hidden || card.contains(e.target) || e.target === cv || keyEl.contains(e.target)) return;
    closeCard(false);
  });
  addEventListener('resize', () => { if (cardName) placeCard(cardName); });
  addEventListener('hashchange', () => {
    const next = parseHash(location.hash, keys);
    if (next.seed === state.seed && next.month === state.month) return;
    stopPlay(false); state = next; paintNow();
  });
  reduce.addEventListener('change', motionPrefs);
}

async function main(){
  const res = await fetch('/data/repo.json');
  if (!res.ok) throw new Error('data ' + res.status);
  data = await res.json();
  keys = data.months.map(m => m.key);
  slider.max = String(keys.length - 1);
  state = parseHash(location.hash, keys);
  header(); buildKey(); motionPrefs(); wire();
  painter = createPainter(cv, data);
  buf = document.createElement('canvas');
  bufPainter = createPainter(buf, data);
  syncMonthUI();
  await fontsReady();
  paintNow();
}

main().catch(err => { console.error(err); say('The paint would not flow: ' + err.message + '. Try reloading.'); });

const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))){
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker', e)));
}
