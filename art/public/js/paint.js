// The watercolour engine. One pool of pigment per code folder, sized by its
// lines of code, with real lines of that folder's code written into the wash.
// No DOM access at import time, so node tests can drive it with a stub canvas.
import { monthName } from './state.js';

export const W = 2400, H = 1560;
const ZONE = { x0: 90, x1: W - 90, y0: 90, y1: 1250 };
const PAPER = '#f6f1e6';
const K = 0.9; // radius = K * sqrt(lines)

export function makeRng(seed){
  let s = seed >>> 0;
  const rnd = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return { rnd, gauss };
}
// An independent stream per part of the painting, so a pool's shape does not
// depend on which other pools exist in a given month.
const stream = (seed, salt) => makeRng((seed ^ Math.imul(salt + 1, 0x9E3779B1)) >>> 0);

export const radiusFor = lines => lines > 0 ? Math.max(16, K * Math.sqrt(lines)) : 0;

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgba = (h, a, k = 1) => { const [r, g, b] = rgb(h); return `rgba(${r * k | 0},${g * k | 0},${b * k | 0},${a})`; };

// Lines per folder at a month end; null or the latest month means today.
export function linesAt(data, name, asOf){
  const f = data.folders.find(x => x.name === name);
  if (!asOf || !data.history || !data.history[asOf]) return f ? f.lines : 0;
  const v = data.history[asOf][name];
  return typeof v === 'number' ? v : (f ? f.lines : 0);
}

export function fontsReady(timeout = 2500){
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  const load = Promise.all(['500 40px Caveat', '400 16px "JetBrains Mono"'].map(f => document.fonts.load(f))).catch(() => {});
  return Promise.race([load, new Promise(r => setTimeout(r, timeout))]);
}

export function createPainter(canvas, data){
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const folders = data.folders.map((f, index) => ({ ...f, index }));
  const months = data.months || [];
  const latest = months.length ? months[months.length - 1].key : null;
  let R = makeRng(1);
  const layouts = new Map();
  const api = { paint, layoutFor, lastLayout: [] };

  function circle(x, y, r, n){
    const p = [];
    for (let i = 0; i < n; i++){ const a = i / n * Math.PI * 2, rr = r * (0.88 + R.rnd() * 0.24); p.push({ x: x + Math.cos(a) * rr, y: y + Math.sin(a) * rr, v: 0.25 + R.rnd() * 0.7 }); }
    return p;
  }
  function deform(poly, depth, k){
    for (let d = 0; d < depth; d++){
      const out = [];
      for (let i = 0; i < poly.length; i++){
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const len = Math.hypot(b.x - a.x, b.y - a.y), v = (a.v + b.v) / 2;
        out.push(a, { x: (a.x + b.x) / 2 + R.gauss() * len * v * k, y: (a.y + b.y) / 2 + R.gauss() * len * v * k, v: v * (0.55 + R.rnd() * 0.3) });
      }
      poly = out;
    }
    return poly;
  }
  function path(poly){ ctx.beginPath(); ctx.moveTo(poly[0].x, poly[0].y); for (const p of poly) ctx.lineTo(p.x, p.y); ctx.closePath(); }

  function paper(draft){
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
    const specks = draft ? 9000 : 26000, fibres = draft ? 300 : 900;
    for (let i = 0; i < specks; i++){
      const x = R.rnd() * W, y = R.rnd() * H, s = R.rnd() * 2.2 + .4;
      ctx.fillStyle = R.rnd() < .5 ? `rgba(120,100,70,${R.rnd() * .05})` : `rgba(255,255,255,${R.rnd() * .5})`;
      ctx.fillRect(x, y, s, s);
    }
    ctx.strokeStyle = 'rgba(140,120,90,.035)'; ctx.lineWidth = 1;
    for (let i = 0; i < fibres; i++){
      const x = R.rnd() * W, y = R.rnd() * H, a = R.rnd() * Math.PI, l = 8 + R.rnd() * 26;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + Math.cos(a) * l * .5 + R.gauss() * 3, y + Math.sin(a) * l * .5 + R.gauss() * 3, x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
    }
  }

  // Positions come from today's sizes only, so a seed keeps its composition
  // in every month; the drawn radius then follows the size at that month.
  function layoutFor(seed){
    if (layouts.has(seed)) return layouts.get(seed).map(p => ({ ...p }));
    const saved = R; R = stream(seed, 1);
    const cx = (ZONE.x0 + ZONE.x1) / 2, cy = (ZONE.y0 + ZONE.y1) / 2;
    const placed = [];
    for (const f of folders){
      const it = { name: f.name, index: f.index, r: radiusFor(f.lines), x: 0, y: 0 };
      let best = null, bs = Infinity;
      for (let t = 0; t < 700; t++){
        const m = it.r * 0.9 + 20;
        const x = ZONE.x0 + m + R.rnd() * (ZONE.x1 - ZONE.x0 - 2 * m), y = ZONE.y0 + m + R.rnd() * (ZONE.y1 - ZONE.y0 - 2 * m);
        let s = Math.hypot((x - cx) * .5, y - cy) * 0.08;
        for (const p of placed){ const d = Math.hypot(p.x - x, p.y - y), want = (p.r + it.r) * 0.98 + 60; if (d < want) s += (want - d) ** 2 * 0.6; }
        if (!placed.length) s = Math.hypot(x - cx + 260 * (R.rnd() - .5), y - cy) * 0.5;
        if (s < bs){ bs = s; best = { x, y }; }
      }
      Object.assign(it, best); placed.push(it);
    }
    R = saved;
    layouts.set(seed, placed);
    if (layouts.size > 8) layouts.delete(layouts.keys().next().value); // keep the last few seeds
    return placed.map(p => ({ ...p }));
  }

  function drops(it){
    const n = Math.min(70, 6 + it.files / 5);
    ctx.globalCompositeOperation = 'multiply';
    for (let i = 0; i < n; i++){
      const a = R.rnd() * Math.PI * 2, d = it.r * (1.05 + Math.abs(R.gauss()) * 0.45), s = R.rnd() ** 3 * 9 + 1.2;
      ctx.fillStyle = rgba(it.color, .25 + R.rnd() * .45);
      ctx.beginPath(); ctx.arc(it.x + Math.cos(a) * d, it.y + Math.sin(a) * d, s, 0, 7); ctx.fill();
    }
  }

  function writeCode(it, base){
    const lines = it.code;
    if (!lines || !lines.length) return; // unwritten pools stay plain wash
    const fs = Math.max(11, Math.min(22, it.r / 9)), lh = fs * 1.5;
    ctx.save(); path(base); ctx.clip();
    ctx.translate(it.x, it.y); ctx.rotate((R.rnd() - .5) * 0.22);
    ctx.font = `400 ${fs}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = rgba(it.color, .3, .5);
    const span = it.r * 1.35; let i = Math.floor(R.rnd() * lines.length);
    for (let y = -span; y < span; y += lh){
      let x = -span + (R.rnd() * 3 | 0) * fs * 1.2;
      while (x < span){ const s = lines[i++ % lines.length]; ctx.fillText(s, x, y); x += ctx.measureText(s).width + fs * 2.5; }
    }
    ctx.restore();
  }

  function granulate(it, base, draft){
    ctx.save(); path(base); ctx.clip(); ctx.globalCompositeOperation = 'multiply';
    const n = it.r * it.r / (draft ? 90 : 30);
    for (let i = 0; i < n; i++){
      const a = R.rnd() * Math.PI * 2, d = Math.sqrt(R.rnd()) * it.r * 1.3, s = R.rnd() * 2 + .5;
      ctx.fillStyle = rgba(it.color, R.rnd() * (draft ? .2 : .14), .8); ctx.fillRect(it.x + Math.cos(a) * d, it.y + Math.sin(a) * d, s, s);
    }
    ctx.restore();
  }

  function backruns(it, draft){
    ctx.globalCompositeOperation = 'source-over';
    const n = 1 + (R.rnd() * 3 | 0), layers = draft ? 3 : 7, a0 = draft ? .08 : .035;
    for (let i = 0; i < n; i++){
      const a = R.rnd() * Math.PI * 2, d = R.rnd() * it.r * .55, r = it.r * (.12 + R.rnd() * .2);
      const base = deform(circle(it.x + Math.cos(a) * d, it.y + Math.sin(a) * d, r, 9), 3, .45);
      for (let l = 0; l < layers; l++){ const p = deform(base.map(q => ({ ...q })), 2, .35); path(p); ctx.fillStyle = `rgba(246,241,230,${a0})`; ctx.fill(); }
      ctx.globalCompositeOperation = 'multiply'; path(base); ctx.strokeStyle = rgba(it.color, .1, .7); ctx.lineWidth = 1.2; ctx.stroke(); ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalCompositeOperation = 'multiply';
  }

  function* bloom(it, draft){
    ctx.globalCompositeOperation = 'multiply';
    const base = deform(circle(it.x, it.y, it.r, 11), 3, 0.42);
    // A draft lays fewer, stronger glazes that add up to about the same depth.
    const L = draft ? 14 : 64, fillA = 1 - (1 - 0.019) ** (64 / L), lineA = 1 - (1 - 0.022) ** (64 / L);
    const writeAt = Math.floor(L * 30 / 64), write = !draft || it.r >= 90;
    for (let l = 0; l < L; l++){
      const p = deform(base.map(q => ({ ...q })), 3, 0.4);
      path(p); ctx.fillStyle = rgba(it.color, fillA); ctx.fill();
      ctx.strokeStyle = rgba(it.color, lineA, .75); ctx.lineWidth = 1.4; ctx.stroke();
      if (l === writeAt && write){ writeCode(it, base); ctx.globalCompositeOperation = 'multiply'; }
      if (l % 9 === 0) yield;
    }
    granulate(it, base, draft);
    backruns(it, draft);
    drops(it);
  }

  function channel(a, b, w){
    const mx = (a.x + b.x) / 2 + R.gauss() * 170, my = (a.y + b.y) / 2 + R.gauss() * 170;
    const passes = 3 + Math.min(5, Math.log2(w + 1));
    ctx.globalCompositeOperation = 'multiply';
    for (let p = 0; p < passes; p++){
      ctx.beginPath();
      for (let i = 0; i <= 80; i++){
        const t = i / 80, u = 1 - t;
        const x = u * u * a.x + 2 * u * t * mx + t * t * b.x + R.gauss() * 1.6, y = u * u * a.y + 2 * u * t * my + t * t * b.y + R.gauss() * 1.6;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = `rgba(70,96,130,${0.025 + R.rnd() * .03})`; ctx.lineWidth = 1 + R.rnd() * (2 + Math.log2(w + 1));
      ctx.lineCap = 'round'; ctx.stroke();
    }
  }

  function pencil(text, x, y, size, rot, a = .8){
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.translate(x, y); ctx.rotate(rot);
    ctx.font = `500 ${size}px Caveat, "Comic Sans MS", cursive`; ctx.fillStyle = `rgba(60,56,50,${a})`; ctx.fillText(text, 0, 0); ctx.restore();
  }

  function labels(items){
    const boxes = [];
    for (const it of items){
      const size = Math.max(30, Math.min(48, 22 + it.r / 12));
      ctx.font = `500 ${size}px Caveat, cursive`;
      const t1 = it.name, t2 = it.lines.toLocaleString('en-US') + ' lines · ' + it.pigment;
      const w = Math.max(ctx.measureText(t1).width, ctx.measureText(t2).width * .62) + 10, h = size * 1.7;
      let best = null, bs = Infinity;
      for (let k = 0; k < 64; k++){
        const a = (k % 16) / 16 * Math.PI * 2, d = it.r * 1.02 + 14 + (k >> 4) * 40;
        let x = it.x + Math.cos(a) * d, y = it.y + Math.sin(a) * d;
        if (Math.cos(a) < -.3) x -= w; else if (Math.abs(Math.cos(a)) <= .3) x -= w / 2;
        if (Math.sin(a) < -.3) y -= h * .3; else y += size * .6;
        const bx = { x, y: y - size, w, h };
        let s = 0;
        if (bx.x < 30 || bx.x + w > W - 30 || bx.y < 30 || bx.y + h > ZONE.y1 + 60) s += 1e6;
        // Touching a rim is fine; a label reaching well into another pool's wash cannot be read.
        for (const o of items){
          const cx = Math.max(bx.x, Math.min(o.x, bx.x + w)), cy = Math.max(bx.y, Math.min(o.y, bx.y + h)), dd = Math.hypot(o.x - cx, o.y - cy);
          if (dd < o.r * (o === it ? .98 : 1.05)) s += (o.r * 1.05 - dd) * 8;
          if (o !== it && dd < o.r * .85) s += (o.r * .85 - dd) * 40;
        }
        for (const o of boxes) if (bx.x < o.x + o.w && bx.x + w > o.x && bx.y < o.y + o.h && bx.y + h > o.y) s += 5e4;
        s += (k >> 4) * 160 + (k % 2 ? 5 : 0);
        if (s < bs){ bs = s; best = bx; }
      }
      boxes.push(best);
      const rot = (R.rnd() - .5) * .05;
      pencil(t1, best.x, best.y + size, size, rot, .85);
      pencil(t2, best.x + 2, best.y + size * 1.62, size * .62, rot, .6);
    }
  }

  function* strip(asIdx){
    const y0 = 1300, x0 = 120, n = Math.max(1, months.length), step = (W - 240) / n;
    const max = Math.max(1, ...months.map(m => m.commits));
    pencil('commits by month', x0, y0 - 14, 34, -.01, .7);
    ctx.strokeStyle = 'rgba(70,64,56,.18)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x0, 1478); ctx.lineTo(W - 120, 1478); ctx.stroke();
    for (let i = 0; i < months.length; i++){
      const { label, commits } = months[i], x = x0 + step * i + step * .12, w = step * .76;
      if (commits && i <= asIdx){
        const h = 26 + (commits / max) * 130, t = i / Math.max(1, months.length - 1);
        const col = t < .5 ? '#c47f22' : t < .8 ? '#2a86bb' : '#2c3d6e';
        const base = deform([{ x, y: 1474 - h, v: .3 }, { x: x + w, y: 1474 - h, v: .3 }, { x: x + w, y: 1474, v: .15 }, { x, y: 1474, v: .15 }], 3, .2);
        ctx.globalCompositeOperation = 'multiply';
        for (let l = 0; l < 30; l++){ const p = deform(base.map(q => ({ ...q })), 3, .3); path(p); ctx.fillStyle = rgba(col, .026); ctx.fill(); ctx.strokeStyle = rgba(col, .02, .75); ctx.stroke(); }
        pencil(String(commits), x + 4, 1474 - h - 10, 28, 0, .7);
      } else {
        ctx.globalCompositeOperation = 'multiply';
        ctx.strokeStyle = 'rgba(70,64,56,.25)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + w / 2, 1468); ctx.lineTo(x + w / 2, 1478); ctx.stroke();
      }
      pencil(label, x + 2, 1520, 28, 0, i <= asIdx ? .65 : .35);
      if (i % 3 === 2) yield;
    }
  }

  function signature(seed, asOf){
    const branch = String(data.ref || 'main').replace(/^origin\//, '');
    let text = `HAND Protocol · ${branch} · ${data.commit || ''} · ${data.generatedAt || ''} · seed ${seed}`;
    if (asOf && asOf !== latest) text += ' · as of ' + monthName(asOf, { short: true });
    ctx.font = '500 30px Caveat, cursive';
    const w = ctx.measureText(text).width;
    pencil(text, W - 90 - w, 62, 30, -.004, .55);
  }

  // Progressive painting: yields often; a yielded object carries a status line.
  // Every paint starts from a clean context, so state left by an earlier or cancelled paint
  // (a blend mode, a line cap) never changes this one: a seed and month always give the same picture.
  function resetContext(){
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.lineWidth = 1;
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
  }

  function* paint(seed, opts = {}){
    resetContext();
    try { yield* paintSteps(seed, opts); }
    finally { resetContext(); } // also runs when a cancelled paint is closed with gen.return()
  }

  function* paintSteps(seed, { asOf = null, quality = 'full', marks = true, channels = true } = {}){
    seed = seed >>> 0;
    const draft = quality === 'draft';
    const when = asOf && months.some(m => m.key === asOf) ? asOf : latest;
    const asIdx = when ? months.findIndex(m => m.key === when) : months.length - 1;
    const pos = layoutFor(seed);
    const items = [];
    for (const p of pos){
      const f = folders[p.index], lines = linesAt(data, f.name, when);
      if (lines > 0) items.push({ ...f, x: p.x, y: p.y, rFull: p.r, r: radiusFor(lines), lines, linesNow: f.lines });
    }
    api.lastLayout = items;

    R = stream(seed, 0);
    yield { status: 'Wetting the paper…' };
    paper(draft); yield;
    const byName = Object.fromEntries(items.map(i => [i.name, i]));
    if (channels) (data.links || []).forEach(([a, b, w], li) => {
      if (!byName[a] || !byName[b]) return;
      R = stream(seed, 50 + li); channel(byName[a], byName[b], Math.min(w, 64)); // the widest stays about 9px
    });
    yield;
    for (const it of items){
      R = stream(seed, 1000 + it.index);
      yield { status: `Laying down ${it.name} in ${it.pigment}…`, folder: it.name };
      yield* bloom(it, draft);
    }
    if (marks){
      R = stream(seed, 7);
      yield { status: 'Pencilling the names…' };
      labels(items);
      R = stream(seed, 8);
      yield* strip(asIdx);
      signature(seed, when);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  return api;
}
