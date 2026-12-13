import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPainter, makeRng, radiusFor, linesAt, asFolders, W, H } from '../public/js/paint.js';
import { parseHash, formatHash, monthName, firstPaintedIndex, joinsFor, topLangs, ariaLabel, DEFAULT_SEED } from '../public/js/state.js';

const data = asFolders(JSON.parse(readFileSync(new URL('../public/data/repo.json', import.meta.url), 'utf8')));
const keys = data.months.map(m => m.key);
const latest = keys.at(-1);

// A 2D context that draws nothing. It records each fillText with the pool being painted, and,
// when asked, every drawing call with the context state it was made in.
function stubCanvas({ log = false } = {}){
  const calls = { fillText: [], log: [], folder: null };
  const state = t => `${t.globalCompositeOperation}|${t.lineCap}|${t.lineJoin}|${t.globalAlpha}|${t.fillStyle}|${t.strokeStyle}|${t.lineWidth}`;
  const ctx = new Proxy({}, {
    get(t, k){
      if (k in t) return t[k];
      if (k === 'measureText') return s => ({ width: String(s).length * (Number(/(\d+(?:\.\d+)?)px/.exec(t.font || '')?.[1]) || 24) * 0.42 });
      if (k === 'fillText') return (s, x, y) => { calls.fillText.push({ folder: calls.folder, text: String(s) }); if (log) calls.log.push('fillText ' + s + ' ' + state(t)); };
      if (log && /^(fill|stroke|fillRect|drawImage)$/.test(k)) return () => calls.log.push(k + ' ' + state(t));
      return () => {};
    },
    set(t, k, v){ t[k] = v; return true; }
  });
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, calls, ctx };
}
// Runs a paint to the end, noting which pool each stretch of drawing belongs to.
const run = (g, calls) => {
  const out = [];
  for (const v of g){ if (!v) continue; out.push(v); if (calls && v.status) calls.folder = v.folder || null; }
  return out;
};

test('month names', () => {
  assert.equal(monthName('2026-12'), 'December 2026');
  assert.equal(monthName('2025-08', { short: true }), 'Aug 2025');
  assert.equal(monthName('2026-13'), '');
  assert.equal(monthName('nope'), '');
});

test('hash parsing and formatting', () => {
  assert.deepEqual(parseHash('#seed=12&month=2026-02', keys), { seed: 12, month: '2026-02', day: null });
  assert.deepEqual(parseHash('', keys), { seed: DEFAULT_SEED, month: latest, day: null });
  assert.deepEqual(parseHash('#seed=-4&month=1999-01', keys), { seed: DEFAULT_SEED, month: latest, day: null });
  assert.deepEqual(parseHash('#seed=abc', keys).seed, DEFAULT_SEED);
  assert.deepEqual(parseHash('#seed=1e5', keys).seed, DEFAULT_SEED);
  assert.equal(formatHash({ seed: 426558, month: '2026-12' }), '#seed=426558&month=2026-12');
  const back = parseHash(formatHash({ seed: 99, month: '2026-06' }), keys);
  assert.deepEqual(back, { seed: 99, month: '2026-06', day: null });
});

test('data helpers', () => {
  const fi = firstPaintedIndex(data);
  assert.ok(fi >= 0 && fi < keys.length && data.folders.some(f => data.history[keys[fi]][f.name] > 0), 'the first painted month holds lines');
  assert.ok(keys.slice(0, fi).every(k => data.folders.every(f => !(data.history[k][f.name] > 0))), 'and no month before it does');
  const web = data.folders.find(f => f.code.length > 0); // the largest written pool
  assert.ok(topLangs(web).length <= 4);
  for (const f of data.folders) assert.ok(topLangs(f).every(l => l.share > 0), `${f.name} shows a 0% language`);
  assert.deepEqual(topLangs({ langs: { mjs: 500, html: 460, js: 30, sh: 2 } }).map(l => l.ext), ['mjs', 'html', 'js']);
  assert.ok(joinsFor(data, web.name).every(j => j.name !== web.name));
  assert.equal(linesAt(data, web.name, latest), web.lines);
  assert.equal(linesAt(data, web.name, null), web.lines);
  const big = data.folders[0];
  assert.ok(ariaLabel(data, latest).includes(`${big.name} (${big.lines.toLocaleString('en-US')} lines, ${big.pigment})`));
  assert.match(ariaLabel({ folders: [{ name: 'a', lines: 5, pigment: 'sepia' }], history: { '2020-01': { a: 0 } } }, '2020-01'), /none of the code/);
});

test('rng is deterministic', () => {
  const a = makeRng(5), b = makeRng(5);
  for (let i = 0; i < 10; i++) assert.equal(a.rnd(), b.rnd());
  assert.equal(radiusFor(0), 0);
  assert.equal(radiusFor(1), 16);
});

test('layout is deterministic per seed and inside the canvas', () => {
  const p1 = createPainter(stubCanvas().canvas, data), p2 = createPainter(stubCanvas().canvas, data);
  const a = p1.layoutFor(426558), b = p2.layoutFor(426558), c = p1.layoutFor(7);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map(p => p.x), c.map(p => p.x));
  assert.equal(a.length, data.folders.length);
  for (const p of a){ assert.ok(p.x > 0 && p.x < W && p.y > 0 && p.y < H, p.name); }
});

test('pools keep their place across months; absent folders are not painted', () => {
  const { canvas } = stubCanvas();
  const painter = createPainter(canvas, data);
  run(painter.paint(11, { asOf: latest, quality: 'draft' }));
  const now = Object.fromEntries(painter.lastLayout.map(p => [p.name, p]));
  assert.equal(painter.lastLayout.length, data.folders.length);
  const mid = keys[firstPaintedIndex(data) + 4];
  run(painter.paint(11, { asOf: mid, quality: 'draft' }));
  const then = painter.lastLayout;
  assert.ok(then.length > 0 && then.length < data.folders.length);
  for (const p of then){
    assert.equal(p.x, now[p.name].x); assert.equal(p.y, now[p.name].y);
    assert.ok(p.r <= now[p.name].r + 1e-9);
    assert.ok(data.history[mid][p.name] > 0);
  }
  run(painter.paint(11, { asOf: keys[0], quality: 'draft' }));
  assert.equal(painter.lastLayout.length, data.folders.filter(f => data.history[keys[0]][f.name] > 0).length, 'only pools with lines in the first month');
});

test('status lines narrate each pool; unwritten pools get no code', () => {
  const { canvas, calls } = stubCanvas();
  const painter = createPainter(canvas, data);
  const statuses = run(painter.paint(3), calls).map(v => v.status).filter(Boolean);
  assert.ok(statuses.includes('Laying down HAND Protocol in raw sienna…'));
  const empty = data.folders.filter(f => !f.code.length).map(f => f.name);
  assert.ok(empty.length > 0);
  const allCode = new Set(data.folders.flatMap(f => f.code));
  for (const f of data.folders){
    const mine = calls.fillText.filter(c => c.folder === f.name);
    if (!f.code.length) assert.ok(!mine.some(c => allCode.has(c.text)), f.name + ' must stay plain wash');
    else assert.ok(mine.length && mine.every(c => f.code.includes(c.text)), f.name + ' writes only its own code');
  }
  assert.ok(calls.fillText.some(c => c.text.includes(`seed 3`) && c.text.includes(data.commit)), 'signature uses the data commit');
});

test('a paint does not depend on what was painted before, even a cancelled paint', () => {
  const B = keys.at(-1), A = keys[firstPaintedIndex(data) + 4];
  const fresh = stubCanvas({ log: true });
  run(createPainter(fresh.canvas, data).paint(5, { asOf: B, quality: 'draft' }));

  const after = stubCanvas({ log: true }), p = createPainter(after.canvas, data);
  run(p.paint(5, { asOf: A, quality: 'draft' }));
  // A cancelled paint, stopped partway through a bloom, then closed the way the app closes it.
  const g = p.paint(9, { asOf: B, quality: 'draft' });
  for (let i = 0; i < 12; i++) g.next();
  assert.equal(after.ctx.globalCompositeOperation, 'multiply', 'stopped mid-bloom');
  g.return();
  assert.equal(after.ctx.globalCompositeOperation, 'source-over', 'closing a paint resets the blend mode');
  after.calls.log.length = 0;
  run(p.paint(5, { asOf: B, quality: 'draft' }));
  assert.equal(after.calls.log.length, fresh.calls.log.length);
  assert.deepEqual(after.calls.log, fresh.calls.log);
});

test('the size scale follows the total, so a large codebase covers about as much paper as the design did', async () => {
  const { scaleFor, totalOf } = await import('../public/js/paint.js');
  assert.equal(scaleFor(100), 0.9, 'a small codebase keeps the designed scale');
  assert.ok(Math.abs(scaleFor(4 * 461050) - 0.45) < 1e-9, 'four times the lines: half the scale');
  const p = createPainter(stubCanvas().canvas, data);
  assert.ok(Math.abs(p.k - scaleFor(totalOf(data))) < 1e-12);
  const pools = p.layoutFor(DEFAULT_SEED);
  const area = pools.reduce((n, q) => n + Math.PI * q.r * q.r, 0), zone = (W - 180) * (1250 - 90);
  assert.ok(area / zone < 0.5, `pools cover ${(area / zone * 100).toFixed(0)}% of the zone`);
  // A timelapse pins one total for every frame.
  assert.equal(createPainter(stubCanvas().canvas, { ...data, scaleTotal: 461050 }).k, 0.9);
});

test("every pool name is written nearer its own pool's rim than any other pool's", () => {
  for (const seed of [DEFAULT_SEED, 7, 123456]){
    for (const opts of [{}, { pinLabels: true, steady: true }]){
      const { canvas } = stubCanvas(), p = createPainter(canvas, data);
      for (const _ of p.paint(seed, { quality: 'draft', ...opts }));
      const pools = new Map(p.lastLayout.map(q => [q.index, q]));
      assert.equal(p.lastLabels.length, p.lastLayout.length, 'every pool has a label');
      for (const l of p.lastLabels){
        const cx = l.nx, cy = l.ny, own = pools.get(l.index), d = q => Math.hypot(q.x - cx, q.y - cy) - q.r;
        for (const q of pools.values()) if (q !== own) assert.ok(d(own) <= d(q), `seed ${seed}: "${l.name}" sits nearer ${q.name}`);
      }
    }
  }
});
