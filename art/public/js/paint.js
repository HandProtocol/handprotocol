// The watercolour engine. One pool of pigment per project, sized by its
// lines of code, with real lines of a public project's code written into the wash.
// A snapshot that carries its day paints with focus: the projects worked on that day are fresh
// (fuller, a dark wet edge, new drops, a soft bloom ring), the rest dry and paler.
// No DOM access at import time, so node tests can drive it with a stub canvas.
import { monthName, focusStrength, focusNote, changedOf } from './state.js';
import { chicagoDate } from './days.js';

export const W = 2400, H = 1560;
const PAPER = '#f6f1e6';
// radius = k * sqrt(lines). k is K while all the code is at most REF_TOTAL lines (the size the
// painting was designed at) and shrinks with the square root of the total past that, so the pools
// cover about as much paper whatever the size of the codebase. One painting (and every frame of a
// timelapse) uses one total, so sizes stay comparable across months and days.
const K = 0.9, REF_TOTAL = 461050;
export const scaleFor = total => K * Math.sqrt(REF_TOTAL / Math.max(REF_TOTAL, Number(total) || 0));

export function makeRng(seed){
  let s = seed >>> 0;
  const rnd = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return { rnd, gauss };
}
// An independent stream per part of the painting, so a pool's shape does not
// depend on which other pools exist in a given month.
const stream = (seed, salt) => makeRng((seed ^ Math.imul(salt + 1, 0x9E3779B1)) >>> 0);

export const radiusFor = (lines, k = K) => lines > 0 ? Math.max(16, k * Math.sqrt(lines)) : 0;
// The total a painting is scaled by: data.scaleTotal (a timelapse pins the newest day's), else the
// snapshot's own total, else the sum of its pools.
export const totalOf = data => data?.scaleTotal ?? data?.totals?.lines ?? (data?.projects || data?.folders || []).reduce((n, f) => n + (f.lines || 0), 0);

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgba = (h, a, k = 1) => { const [r, g, b] = rgb(h); return `rgba(${r * k | 0},${g * k | 0},${b * k | 0},${a})`; };

// Data v2 ships projects keyed by slug; the painting still reads folders keyed by name. This view
// gives v2 data the v1 shape (v1 data passes through as it is).
export function asFolders(data){
  if (!data || Array.isArray(data.folders) || !Array.isArray(data.projects)) return data;
  const nameOf = Object.fromEntries(data.projects.map(p => [p.slug, p.name]));
  const rekey = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [nameOf[k] ?? k, v]));
  return {
    ...data,
    folders: data.projects,
    links: (data.links || []).map(([a, b, w]) => [nameOf[a] ?? a, nameOf[b] ?? b, w]),
    history: Object.fromEntries(Object.entries(data.history || {}).map(([m, h]) => [m, rekey(h)])),
    totals: { ...data.totals, folders: data.totals?.projects ?? data.totals?.folders },
  };
}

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

// scale paints the same picture on a smaller canvas (the timelapse player paints at half size so a
// draft frame keeps up with 8 days a second); cachePaper keeps each seed's paper as an image.
// width/height paint on another paper (the vertical timelapse uses a portrait sheet); every part
// of the composition follows the paper. labelScale makes the pencil larger for a small screen.
export function createPainter(canvas, data, { scale = 1, cachePaper = false, width = W, height = H, labelScale = 1 } = {}){
  data = asFolders(data);
  const PW = width, PH = height, ZONE = { x0: 90, x1: PW - 90, y0: 90, y1: PH - 310 };
  const kk = scaleFor(totalOf(data)), rad = lines => radiusFor(lines, kk);
  canvas.width = Math.round(PW * scale); canvas.height = Math.round(PH * scale);
  let ctx = canvas.getContext('2d');
  const folders = data.folders.map((f, index) => ({ ...f, index }));
  const months = data.months || [];
  const latest = months.length ? months[months.length - 1].key : null;
  const nameOf = Object.fromEntries(folders.filter(f => f.slug).map(f => [f.slug, f.name]));
  let R = makeRng(1), labelSeed = 0;
  const layouts = new Map();
  const api = { paint, layoutFor, lastLayout: [], lastLabels: [], k: kk };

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

  let paperCache = null;
  function paper(draft, seed){
    if (cachePaper && typeof OffscreenCanvas !== 'undefined'){
      const key = seed + (draft ? 'd' : 'f');
      if (paperCache?.key !== key){
        const off = new OffscreenCanvas(canvas.width, canvas.height), live = ctx;
        ctx = off.getContext('2d'); ctx.setTransform(scale, 0, 0, scale, 0, 0);
        try { paperOn(draft); } finally { ctx = live; }
        paperCache = { key, img: off };
      }
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(paperCache.img, 0, 0); ctx.restore();
      return;
    }
    paperOn(draft);
  }
  function paperOn(draft){
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, PW, PH);
    const area = PW * PH / (W * H), specks = Math.round((draft ? 9000 : 26000) * area), fibres = Math.round((draft ? 300 : 900) * area);
    for (let i = 0; i < specks; i++){
      const x = R.rnd() * PW, y = R.rnd() * PH, s = R.rnd() * 2.2 + .4;
      ctx.fillStyle = R.rnd() < .5 ? `rgba(120,100,70,${R.rnd() * .05})` : `rgba(255,255,255,${R.rnd() * .5})`;
      ctx.fillRect(x, y, s, s);
    }
    ctx.strokeStyle = 'rgba(140,120,90,.035)'; ctx.lineWidth = 1;
    for (let i = 0; i < fibres; i++){
      const x = R.rnd() * PW, y = R.rnd() * PH, a = R.rnd() * Math.PI, l = 8 + R.rnd() * 26;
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
      const it = { name: f.name, index: f.index, r: rad(f.lines), x: 0, y: 0 };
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

  function drops(it, k = 1){
    const n = Math.min(70, 6 + it.files / 5) * k;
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

  function* bloom(it, draft, steady = false){
    ctx.globalCompositeOperation = 'multiply';
    const base = deform(circle(it.x, it.y, it.r, 11), 3, 0.42);
    // A draft lays fewer, stronger glazes that add up to about the same depth. With focus, a dry
    // pool lays about a quarter fewer, a little paler; a fresh one stronger glazes, by how much
    // was worked on (no day: as it always was).
    // steady (timelapse frames): the glaze barely changes with focus, so a pool keeps its hue from
    // one frame to the next and the wet edge and bloom ring carry the day's work instead.
    const f = it.fresh, dry = !!f && !f.worked, s = f && f.worked ? f.s : 0;
    const L0 = draft ? 14 : 64, L = dry && !steady ? Math.round(L0 * 0.74) : L0;
    const fillK = steady ? (dry ? 0.95 : 1 + 0.1 * s) : (dry ? 0.88 : 1 + 0.5 * s), lineK = steady ? (dry ? 0.95 : 1 + 0.15 * s) : (dry ? 0.85 : 1 + 0.6 * s);
    const fillA = (1 - (1 - 0.019) ** (64 / L0)) * fillK, lineA = (1 - (1 - 0.022) ** (64 / L0)) * lineK;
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
    drops(it, dry && !steady ? 0.5 : 1);
    if (f && f.worked) fresh(it, base, s);
  }

  // Wet paint: a pale bloom ring spreading past the rim, a darker tide line where the wash pooled,
  // and a few new drops. s (0..1) is how much was worked on that day.
  function fresh(it, base, s){
    ctx.globalCompositeOperation = 'multiply';
    const halo = deform(circle(it.x, it.y, it.r * (1.1 + 0.12 * s) + 10, 13), 3, 0.35);
    for (let l = 0; l < 3; l++){
      const p = deform(halo.map(q => ({ ...q })), 2, 0.3);
      ctx.beginPath();
      ctx.moveTo(p[0].x, p[0].y); for (const q of p) ctx.lineTo(q.x, q.y); ctx.closePath();
      ctx.moveTo(base[0].x, base[0].y); for (let i = base.length - 1; i >= 0; i--) ctx.lineTo(base[i].x, base[i].y); ctx.closePath();
      ctx.fillStyle = rgba(it.color, 0.03 + 0.035 * s); ctx.fill('evenodd');
      if (l === 2){ path(p); ctx.strokeStyle = rgba(it.color, 0.06 + 0.08 * s, 0.7); ctx.lineWidth = 1.3; ctx.stroke(); }
    }
    for (let l = 0; l < 3; l++){
      const p = deform(base.map(q => ({ ...q })), 2, 0.22);
      path(p); ctx.strokeStyle = rgba(it.color, 0.1 + 0.2 * s, 0.55); ctx.lineWidth = 1.4 + 2.2 * s * (1 - l * 0.3); ctx.stroke();
    }
    const n = Math.round(3 + 12 * s);
    for (let i = 0; i < n; i++){
      const a = R.rnd() * Math.PI * 2, d = it.r * (0.92 + Math.abs(R.gauss()) * 0.32), sz = R.rnd() ** 2 * 7 + 2.2;
      const x = it.x + Math.cos(a) * d, y = it.y + Math.sin(a) * d;
      ctx.fillStyle = rgba(it.color, 0.4 + R.rnd() * 0.35); ctx.beginPath(); ctx.arc(x, y, sz, 0, 7); ctx.fill();
      if (sz > 5){ ctx.strokeStyle = rgba(it.color, 0.35, 0.55); ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(x, y, sz * 0.92, 0, 7); ctx.stroke(); }
    }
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

  // A label's box for each pool, out of the way of every pool's wash and of the other labels. It is
  // tried at full size, then smaller, and never placed nearer another pool's rim than its own,
  // so a crowded painting gets smaller names rather than names under the wrong pool. place lists
  // the pools to place labels for (a timelapse places every pool at its full size once, so labels
  // never jump from frame to frame); avoid the pools whose wash a label must keep out of.
  function placeLabels(place, avoid, reserved = []){
    const boxes = reserved.slice(), out = new Map();
    const hits = (bx, w, h) => boxes.some(o => bx.x < o.x + o.w && bx.x + w > o.x && bx.y < o.y + o.h && bx.y + h > o.y);
    for (const it of place){
      const base = Math.max(30, Math.min(48, 22 + it.r / 12)) * labelScale;
      const t1 = it.name, t2 = it.lines.toLocaleString('en-US') + ' lines · ' + it.pigment;
      let pick = null, pickS = Infinity;
      for (const shrink of [1, .84, .7, .58]){
        const size = base * shrink;
        ctx.font = `500 ${size}px Caveat, cursive`;
        const nw = ctx.measureText(t1).width, w = Math.max(nw, ctx.measureText(t2).width * .62) + 10, h = size * 1.7;
        let best = null, bs = Infinity;
        // Six rings outside the rim, then (a large pool only) one inside its own wash, the last resort
        // before a label would touch a neighbour.
        for (let k = 0; k < (it.r > 70 ? 112 : 96); k++){
          const inner = k >= 96, a = (k % 16) / 16 * Math.PI * 2, d = inner ? it.r * .45 : it.r * 1.02 + 14 + (k >> 4) * 26 * shrink;
          let x = it.x + Math.cos(a) * d, y = it.y + Math.sin(a) * d;
          if (Math.cos(a) < -.3) x -= w; else if (Math.abs(Math.cos(a)) <= .3) x -= w / 2;
          if (Math.sin(a) < -.3) y -= h * .3; else y += size * .6;
          // Whose name it reads as: the pool whose rim is nearest the middle of the name itself (the
          // first line, left-aligned), with a margin, so a name between two pools is not ambiguous.
          const bx = { x, y: y - size, w, h, nx: x + nw / 2, ny: y - size * .4 }, cx = bx.nx, cy = bx.ny, own = Math.hypot(it.x - cx, it.y - cy) - it.r + 14;
          let s = 0;
          if (bx.x < 30 || bx.x + w > PW - 30 || bx.y < 30 || bx.y + h > ZONE.y1 + 60) s += 1e6;
          // Touching a rim is fine; a label reaching well into another pool's wash cannot be read.
          for (const o of avoid){
            const qx = Math.max(bx.x, Math.min(o.x, bx.x + w)), qy = Math.max(bx.y, Math.min(o.y, bx.y + h)), dd = Math.hypot(o.x - qx, o.y - qy);
            if (dd < o.r * (o.index === it.index ? .98 : 1.05) && !(inner && o.index === it.index)) s += (o.r * 1.05 - dd) * 8;
            if (o.index !== it.index && dd < o.r * .85) s += (o.r * .85 - dd) * 40;
            if (o.index !== it.index && Math.hypot(o.x - cx, o.y - cy) - o.r < own) s += 1e5; // nearer that pool's rim: it would read as its name
          }
          if (hits(bx, w, h)) s += 5e4;
          s += inner ? 3000 : (k >> 4) * 160 + (k % 2 ? 5 : 0);
          if (s < bs){ bs = s; best = { ...bx, size }; }
        }
        const cost = bs + (1 - shrink) * 2000; // a smaller label costs a little: keep the largest that is clear
        if (cost < pickS){ pickS = cost; pick = best; }
        if (bs < 4e3) break; // clear of every wash and label: no need to go smaller
      }
      boxes.push(pick); out.set(it.index, pick);
    }
    return out;
  }

  function labels(items, reserved = [], pinned = null){
    const place = pinned || items;
    const boxes = placeLabels(place, place, reserved);
    api.lastLabels = [];
    for (const it of items){
      const b = boxes.get(it.index); if (!b) continue;
      const rot = (stream(labelSeed, 7000 + it.index).rnd() - .5) * .05, size = b.size;
      const t2 = it.lines.toLocaleString('en-US') + ' lines · ' + it.pigment;
      pencil(it.name, b.x, b.y + size, size, rot, .85);
      pencil(t2, b.x + 2, b.y + size * 1.62, size * .62, rot, .6);
      api.lastLabels.push({ index: it.index, name: it.name, x: b.x, y: b.y, w: b.w, h: b.h, nx: b.nx, ny: b.ny });
    }
  }

  function* strip(asIdx, commitsOf = null){
    const y0 = PH - 260, x0 = 120, n = Math.max(1, months.length), step = (PW - 240) / n, b = PH - 86;
    const max = Math.max(1, ...months.map(m => m.commits));
    pencil('commits by month', x0, y0 - 14, 34, -.01, .7);
    ctx.strokeStyle = 'rgba(70,64,56,.18)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x0, b + 4); ctx.lineTo(PW - 120, b + 4); ctx.stroke();
    for (let i = 0; i < months.length; i++){
      const { label, key } = months[i], x = x0 + step * i + step * .12, w = step * .76;
      const commits = commitsOf ? (commitsOf[key] || 0) : months[i].commits;
      if (commits && i <= asIdx){
        const h = 26 + (commits / max) * 130, t = i / Math.max(1, months.length - 1);
        const col = t < .5 ? '#c47f22' : t < .8 ? '#2a86bb' : '#2c3d6e';
        const base = deform([{ x, y: b - h, v: .3 }, { x: x + w, y: b - h, v: .3 }, { x: x + w, y: b, v: .15 }, { x, y: b, v: .15 }], 3, .2);
        ctx.globalCompositeOperation = 'multiply';
        for (let l = 0; l < 30; l++){ const p = deform(base.map(q => ({ ...q })), 3, .3); path(p); ctx.fillStyle = rgba(col, .026); ctx.fill(); ctx.strokeStyle = rgba(col, .02, .75); ctx.stroke(); }
        pencil(String(commits), x + 4, b - h - 10, 28, 0, .7);
      } else {
        ctx.globalCompositeOperation = 'multiply';
        ctx.strokeStyle = 'rgba(70,64,56,.25)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + w / 2, b - 6); ctx.lineTo(x + w / 2, b + 4); ctx.stroke();
      }
      pencil(label, x + 2, PH - 40, 28, 0, i <= asIdx ? .65 : .35);
      if (i % 3 === 2) yield;
    }
  }

  function signatureText(seed, asOf, sign){
    const branch = String(data.ref || 'main').replace(/^origin\//, '');
    let text = `HAND Protocol · ${branch} · ${sign?.commit ?? data.commit ?? ''} · ${sign?.date ?? data.generatedAt ?? ''} · seed ${seed}`;
    if (!sign && asOf && asOf !== latest) text += ' · as of ' + monthName(asOf, { short: true });
    return text;
  }
  function signature(text){
    ctx.font = '500 30px Caveat, cursive';
    const w = ctx.measureText(text).width;
    pencil(text, PW - 90 - w, 62, 30, -.004, .55);
    return w;
  }

  // The day's focus, pencilled at the top left in the room the signature leaves. -> its box.
  function note(text, sigW){
    const room = PW - 90 - sigW - 70 - 90;
    let size = 34;
    ctx.font = `500 ${size}px Caveat, cursive`;
    const w0 = ctx.measureText(text).width;
    if (w0 > room) size = Math.max(24, Math.floor(size * room / w0));
    ctx.font = `500 ${size}px Caveat, cursive`;
    const w = ctx.measureText(text).width;
    // Lifted out with a damp brush first, so the pencil reads where a pool has bled up to the edge.
    ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.translate(90, 60); ctx.rotate(-.004);
    ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(246,241,230,.2)';
    for (const k of [.5, .36, .22]){ ctx.lineWidth = size * k; ctx.strokeText(text, 0, 0); } // soft-edged without a blur filter, which is slow
    ctx.restore();
    pencil(text, 90, 60, size, -.004, .7);
    return { x: 80, y: 60 - size, w: w + 20, h: size * 1.4 };
  }

  // Progressive painting: yields often; a yielded object carries a status line.
  // Every paint starts from a clean context, so state left by an earlier or cancelled paint
  // (a blend mode, a line cap) never changes this one: a seed and month always give the same picture.
  function resetContext(){
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.lineWidth = 1;
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
  }

  function* paint(seed, opts = {}){
    resetContext();
    try { yield* paintSteps(seed, opts); }
    finally { resetContext(); } // also runs when a cancelled paint is closed with gen.return()
  }

  // Options for a timelapse frame, painted in this painter's layout (today's sizes, so pools grow in
  // place): lines { slug: n } the frame's sizes, day its { date, projects }, sign { commit, date }
  // for the signature, commits { 'YYYY-MM': n } for the strip, with asOf the frame's month.
  // focus: false paints without the day's focus; today says whether the day is today.
  // For a film: fresh { slug: s } sets how wet each pool is (a timelapse lets a pool dry over a few
  // days), steady keeps each pool's hue from frame to frame, pinLabels places every label once for
  // the whole film (from the layout's full sizes), and note: false leaves the focus note out (the
  // vertical cut writes it above the painting).
  function* paintSteps(seed, { asOf = null, quality = 'full', marks = true, channels = true, lines: sizes = null, day, sign = null, commits = null, focus = true, today,
    fresh: wet = null, steady = false, pinLabels = false, note: withNote = true } = {}){
    seed = seed >>> 0; labelSeed = seed;
    const draft = quality === 'draft';
    const when = asOf && months.some(m => m.key === asOf) ? asOf : latest;
    const asIdx = when ? months.findIndex(m => m.key === when) : months.length - 1;
    // Focus belongs to a day: the snapshot's own when it is painted as it is, a frame's when given.
    const fday = !focus ? null : day !== undefined ? day : (when === latest && !sizes ? data.day : null);
    const fp = !fday ? null : fday.projects && typeof fday.projects === 'object' ? fday.projects : {}; // a quiet day: every pool dry
    const pos = layoutFor(seed);
    const items = [];
    for (const p of pos){
      const f = folders[p.index], lines = sizes ? (sizes[f.slug ?? f.name] || 0) : linesAt(data, f.name, when);
      if (lines <= 0) continue;
      const it = { ...f, x: p.x, y: p.y, rFull: p.r, r: rad(lines), lines, linesNow: f.lines };
      if (fp){
        const d = fp[f.slug];
        const s = wet ? Math.min(1, Math.max(0, Number(wet[f.slug]) || 0)) : focusStrength(changedOf(d), d?.commits || 0);
        it.fresh = { worked: s > 0, s };
      }
      items.push(it);
    }
    api.lastLayout = items;

    R = stream(seed, 0);
    yield { status: 'Wetting the paper…' };
    paper(draft, seed); yield;
    const byName = Object.fromEntries(items.map(i => [i.name, i]));
    if (channels) (data.links || []).forEach(([a, b, w], li) => {
      if (!byName[a] || !byName[b]) return;
      R = stream(seed, 50 + li); channel(byName[a], byName[b], Math.min(w, 64)); // the widest stays about 9px
    });
    yield;
    for (const it of items){
      R = stream(seed, 1000 + it.index);
      yield { status: `Laying down ${it.name} in ${it.pigment}…`, folder: it.name };
      yield* bloom(it, draft, steady);
    }
    if (marks){
      R = stream(seed, 7);
      yield { status: 'Pencilling the names…' };
      ctx.font = '500 30px Caveat, cursive';
      const sigText = signatureText(seed, when, sign), sigW = ctx.measureText(sigText).width;
      let reserved = fday && withNote ? [note(focusNote(fday.date, fp, nameOf, { today: today ?? fday.date === chicagoDate() }), sigW)] : [];
      // A film keeps the note's whole strip free, so a longer note on one day moves no label.
      if (pinLabels && withNote) reserved = [{ x: 80, y: 60 - 34, w: Math.max(0, PW - 90 - sigW - 70 - 80), h: 34 * 1.4 }];
      // Pinned: every pool of the layout at its full size, with its full line count, so a label's
      // place depends on nothing that changes from day to day.
      const pinned = pinLabels ? pos.map(p => { const f = folders[p.index]; return { ...f, x: p.x, y: p.y, r: p.r, lines: f.lines }; }) : null;
      labels(items, reserved, pinned);
      R = stream(seed, 8);
      yield* strip(asIdx, commits);
      signature(sigText);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  return api;
}
