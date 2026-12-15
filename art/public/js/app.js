import { createPainter, fontsReady, makeRng, asFolders, W, H } from './paint.js';
import { parseHash, parseDay, formatHash, monthName, fmt, linesFor, firstPaintedIndex, joinsFor, topLangs, ariaLabel, plural, deltaText, changedOf, focusNote, mapOrder, poolKind } from './state.js';
import { MAP_DEFAULT, STORE_KEY, clampMap, mapFromPointer, mapFromKey, splitValues, readStored, writeStored, toCanvasPoint } from './layout.js';
import { chicagoDate, cleanIndex, dayLabel, seedForDate, snapshotPath } from './days.js';

const STEP_MS = 600;

const $ = id => document.getElementById(id);
const cv = $('art'), ov = $('overlay'), octx = ov.getContext('2d');
const statusEl = $('status'), captionEl = $('caption-line'), toastEl = $('toast');
const btnRepaint = $('repaint'), btnShare = $('share'), btnSave = $('save'), btnPlay = $('play');
const slider = $('month'), monthOut = $('month-out'), keyEl = $('key');
const card = $('card'), cardTitle = $('card-title'), cardBody = $('card-body'), cardSwatch = $('card-swatch'), cardClose = $('card-close');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

let data, keys, painter, bufPainter, buf;
let state = { seed: 0, month: null, day: null };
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
  monthOut.textContent = i === keys.length - 1 ? name + (state.day ? '' : ' (today)') : name;
  const latest = i === keys.length - 1;
  // A repainted daily piece is no longer the day's own painting: say whose code it is.
  const dayWord = state.day && (state.seed === seedForDate(state.day) ? `Painted on ${dayLabel(state.day)}` : `From the code of ${dayLabel(state.day)}`);
  $('caption-title').textContent = state.day
    ? (latest ? dayWord : `${dayWord}, as it was in ${name}`)
    : (latest ? (data.day && data.day.date !== chicagoDate() ? `The HAND code, as ${dayLabel(data.day.date)} ended` : 'The HAND code, today') : `The HAND code, as it was in ${name}`);
  slider.setAttribute('aria-valuetext', name);
  const focus = latest && data.day ? ' ' + focusNote(data.day.date, data.day.projects, nameOf(), { today: data.day.date === chicagoDate() }) : '';
  cv.setAttribute('aria-label', ariaLabel(data, state.month) + focus);
  const max = Math.max(...data.folders.map(f => f.lines));
  for (const f of data.folders){
    const r = rows.get(f.name), lines = linesFor(data, f, state.month);
    r.lines.textContent = lines > 0 ? fmt(lines) : 'not yet';
    r.bar.style.width = (lines / max * 100).toFixed(2) + '%';
    r.el.classList.toggle('absent', lines <= 0);
    r.delta.hidden = !latest || !r.delta.textContent; // the day's change belongs to the day, not to a past month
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

const nameOf = () => Object.fromEntries(data.folders.filter(f => f.slug).map(f => [f.slug, f.name]));

function dryCaption(){
  const date = dateText(data.generatedAt);
  return `Pigment on paper, painted from commit ${data.commit} on ${state.day ? dayLabel(state.day) : date}. Seed ${state.seed}.`;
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
  say(layout.length ? `${monthName(state.month)}: ${plural(layout.length, 'project')}, ${fmt(total)} lines.` : `${monthName(state.month)}: no code painted yet.`);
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
// Measured at every event, so it holds at any size the layout gives the sheet.
const toCanvas = e => toCanvasPoint(e.clientX, e.clientY, cv.getBoundingClientRect(), W, H);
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
  const kind = poolKind(f);
  // A named project shows its kind; a private one shows nothing of how it is written.
  if (kind === 'named' && f.kind) addRow('Kind', f.kind);
  const langs = topLangs(f);
  if (langs.length && f.visibility !== 'private' && kind !== 'private') addRow('Languages', langs.map(l => `${l.ext} ${l.share}%`).join(', '));
  const d = data.day?.projects?.[f.slug];
  if (latest && d && (changedOf(d) || d.commits)){
    const word = data.day.date === chicagoDate() ? 'Today' : `On ${dayLabel(data.day.date)}`;
    addRow(word, [deltaText(d.added, d.removed) && deltaText(d.added, d.removed) + ' lines', d.commits ? plural(d.commits, 'commit') : ''].filter(Boolean).join(', '));
  }
  const joins = joinsFor(data, f.name);
  addRow('Joined to', joins.length ? joins.slice(0, 6).map(j => j.name).join(', ') + (joins.length > 6 ? ` and ${joins.length - 6} more` : '') : (f.slug ? 'no other project' : 'no other folder'));
  if (f.group === 'private') addRow('Holds', 'private projects, painted together and never named');
  else if (f.memberCount) addRow('Holds', f.group === 'legacy' ? `${f.memberCount} earlier projects, painted as one pool` : f.slug ? `${f.memberCount} sites` : `${f.memberCount} ${/private/.test(f.name) ? 'private' : 'small'} folders, painted as one pool`);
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
  if (!b.width) return;
  const s = b.width / W, cw = card.offsetWidth, ch = card.offsetHeight;
  const ox = b.left - stage.left, oy = b.top - stage.top; // the sheet within the stage
  let x = 16, y = 16;
  if (it){
    const px = ox + it.x * s, py = oy + it.y * s, pr = it.r * s;
    x = px + pr + 14 + cw <= stage.width ? px + pr + 14 : px - pr - 14 - cw;
    if (x < 8) x = Math.min(Math.max(8, px - cw / 2), stage.width - cw - 8);
    y = Math.min(Math.max(8, py - ch / 2), Math.max(8, oy + b.height - ch - 8));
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
  for (const f of mapOrder(data.folders)){
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'row';
    b.style.setProperty('--c', f.color);
    const sw = document.createElement('span'); sw.className = 'swatch'; sw.setAttribute('aria-hidden', 'true'); sw.style.setProperty('--c', f.color);
    const name = document.createElement('span'); name.className = 'name'; name.textContent = f.name;
    const pig = document.createElement('span'); pig.className = 'pig'; pig.textContent = f.pigment;
    const d = data.day?.projects?.[f.slug];
    const delta = document.createElement('b'); delta.className = 'delta';
    delta.textContent = d && changedOf(d) ? deltaText(d.added, d.removed) : '';
    if (delta.textContent) delta.setAttribute('aria-label', `${delta.textContent} lines ${data.day.date === chicagoDate() ? 'today' : 'that day'}`);
    delta.hidden = !delta.textContent;

    const lines = document.createElement('span'); lines.className = 'lines';
    const bar = document.createElement('span'); bar.className = 'bar'; bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('i'); bar.append(fill);
    b.append(sw, name, pig, lines, bar, delta);
    b.addEventListener('pointerenter', () => setHover(f.name));
    b.addEventListener('pointerleave', () => setHover(null));
    b.addEventListener('focus', () => setHover(f.name));
    b.addEventListener('blur', () => setHover(null));
    b.addEventListener('click', () => { cardName === f.name ? closeCard() : openCard(f.name, b, true); });
    li.append(b); keyEl.append(li);
    rows.set(f.name, { el: b, lines, bar: fill, delta });
  }
}

// ---------- wiring ----------
function dateText(s){
  const d = new Date(s + 'T12:00:00Z');
  return isNaN(d) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function header(){
  const t = data.totals;
  const where = data.projects ? "across HAND's repos (the private ones by size only)" : 'painted from the main branch';
  $('totals').textContent = `${fmt(t.lines)} lines of code in ${plural(t.folders, data.projects ? 'project' : 'folder')} and ${plural(t.commits, 'commit')}, ${where}${state.day ? ', on ' + dayLabel(state.day) : ''}.`;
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
  // The sheet changes size with the window, the splitter and the fold: keep the card by its pool.
  new ResizeObserver(() => { if (cardName) placeCard(cardName); }).observe($('stage'));
  addEventListener('hashchange', () => {
    if (parseDay(location.hash) !== state.day){ location.reload(); return; } // another day's snapshot
    const next = parseHash(location.hash, keys);
    if (next.seed === state.seed && next.month === state.month) return;
    stopPlay(false); state = next; paintNow();
  });
  reduce.addEventListener('change', motionPrefs);
}

// ---------- the splitter and the fold (desk layout only; the CSS hides both elsewhere) ----------
const layoutEl = $('layout'), split = $('split'), fold = $('fold');
let prefs = { map: MAP_DEFAULT, collapsed: false };
const rowWidth = () => layoutEl.getBoundingClientRect().width;

function loadPrefs(){
  try { prefs = readStored(localStorage.getItem(STORE_KEY)); } catch { /* storage blocked: defaults */ }
}
function savePrefs(){
  try { localStorage.setItem(STORE_KEY, writeStored(prefs)); } catch { /* storage blocked: this visit only */ }
}
function applyLayout(){
  const total = rowWidth();
  const w = total ? clampMap(prefs.map, total) : prefs.map;
  layoutEl.style.setProperty('--map-w', w + 'px');
  layoutEl.classList.toggle('folded', prefs.collapsed);
  const v = splitValues(w, total || 1200);
  split.setAttribute('aria-valuenow', v.now);
  split.setAttribute('aria-valuemin', v.min);
  split.setAttribute('aria-valuemax', v.max);
  split.setAttribute('aria-valuetext', `Painting ${v.now}% of the width, colour map ${w} pixels`);
  fold.setAttribute('aria-expanded', String(!prefs.collapsed));
  fold.setAttribute('aria-label', prefs.collapsed ? 'Open the colour map' : 'Fold the colour map away');
  if (prefs.collapsed && cardName && !card.hidden) placeCard(cardName);
}
function setMap(w, save = true){
  prefs.map = w; applyLayout();
  if (save) savePrefs();
}
function wireLayout(){
  loadPrefs(); applyLayout();
  split.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    split.classList.add('dragging'); document.documentElement.classList.add('resizing');
    split.focus({ preventScroll: true });
  });
  split.addEventListener('pointermove', e => {
    if (!split.hasPointerCapture(e.pointerId)) return;
    const b = layoutEl.getBoundingClientRect();
    setMap(mapFromPointer(e.clientX, b.left, b.right), false);
  });
  const end = e => {
    if (!split.classList.contains('dragging')) return;
    split.classList.remove('dragging'); document.documentElement.classList.remove('resizing');
    if (split.hasPointerCapture(e.pointerId)) split.releasePointerCapture(e.pointerId);
    savePrefs();
  };
  split.addEventListener('pointerup', end);
  split.addEventListener('pointercancel', end);
  split.addEventListener('lostpointercapture', end);
  split.addEventListener('dblclick', () => setMap(MAP_DEFAULT));
  split.addEventListener('keydown', e => {
    if (e.key === 'Enter'){ e.preventDefault(); setMap(MAP_DEFAULT); return; }
    const w = mapFromKey(e.key, clampMap(prefs.map, rowWidth()), rowWidth(), { shift: e.shiftKey });
    if (w === null) return;
    e.preventDefault(); setMap(w);
  });
  fold.addEventListener('click', () => {
    prefs.collapsed = !prefs.collapsed; applyLayout(); savePrefs();
    fold.focus({ preventScroll: true });
  });
  // A narrower window may leave less room for the map than it had: clamp, without saving.
  new ResizeObserver(() => applyLayout()).observe(layoutEl);
}

// ---------- daily pieces ----------
// The header offers today's piece once the daily run has kept one.
async function todayLink(){
  try {
    const res = await fetch('/data/archive/index.json');
    if (!res.ok) return;
    const today = chicagoDate();
    const e = cleanIndex(await res.json()).days.find(d => d.date === today);
    if (!e || state.day === today) return;
    const a = $('today-link');
    a.href = '/' + formatHash({ day: today, seed: e.seed });
    a.hidden = false;
  } catch { /* no archive yet */ }
}

async function loadData(day){
  if (day){
    // Offline with the day not cached yet is like a day never kept: show today instead.
    const res = await fetch(snapshotPath(day)).catch(() => null);
    if (res?.ok) return { data: await res.json(), day };
    toast(res ? `No daily piece was kept on ${dayLabel(day)}; showing today.` : `The piece from ${dayLabel(day)} needs a connection; showing today.`);
  }
  const res = await fetch('/data/repo.json');
  if (!res.ok) throw new Error('data ' + res.status);
  return { data: await res.json(), day: null };
}

async function main(){
  wireLayout();
  const got = await loadData(parseDay(location.hash));
  data = asFolders(got.data);
  keys = data.months.map(m => m.key);
  slider.max = String(keys.length - 1);
  state = parseHash(got.day ? location.hash : location.hash.replace(/(^#|&)day=[^&]*/, '$1'), keys);
  header(); buildKey(); motionPrefs(); wire();
  // The header settles (today's link or not) before the brush starts, so nothing moves mid-paint.
  const linked = Promise.race([todayLink(), new Promise(r => setTimeout(r, 800))]);
  painter = createPainter(cv, data);
  buf = document.createElement('canvas');
  bufPainter = createPainter(buf, data);
  syncMonthUI();
  await Promise.all([fontsReady(), linked]);
  paintNow();
}

main().catch(err => { console.error(err); say('The paint would not flow: ' + err.message + '. Try reloading.'); });

const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))){
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker', e)));
}
