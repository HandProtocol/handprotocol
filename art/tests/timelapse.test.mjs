import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rendererHash, listDays, pinLayout, relayoutReason, frameData, frameOptions, focusNote, frameJob, frameKey, frameFiles, staleFrames, ffmpegArgs, RENDERER } from '../scripts/timelapse.mjs';
import { radiusFor } from '../public/js/paint.js';
import { scratch, cleanup } from './fixture.mjs';

const P = (slug, lines, extra = {}) => ({ slug, name: slug.toUpperCase(), color: '#123456', pigment: 'ink', lines, files: 3, code: [], ...extra });
const snap = (date, projects, day = {}) => ({
  generatedAt: date, ref: 'origin/main', commit: 'abc1234', totals: { lines: projects.reduce((s, p) => s + p.lines, 0), files: 1, projects: projects.length, commits: 1 },
  projects, links: [['a', 'b', 2], ['a', 'gone', 1]], months: [{ key: date.slice(0, 7), label: 'x', commits: 4 }], history: {}, day: { date, projects: day },
});

test('the archive days are listed oldest first, within the range, and only real days', () => {
  const dir = scratch();
  try {
    for (const f of ['2026-01-02.json', '2026-01-01.json', '2026-01-03.json', 'index.json', '2026-01-01.webp', '2026-02-30.json']) writeFileSync(join(dir, f), '{}');
    assert.deepEqual(listDays(dir), ['2026-01-01', '2026-01-02', '2026-01-03']);
    assert.deepEqual(listDays(dir, { from: '2026-01-02' }), ['2026-01-02', '2026-01-03']);
    assert.deepEqual(listDays(dir, { to: '2026-01-02' }), ['2026-01-01', '2026-01-02']);
    assert.deepEqual(listDays(join(dir, 'nope')), []);
  } finally { cleanup(dir); }
});

test('the pinned layout follows the latest snapshot, then projects only older days had', () => {
  const latest = snap('2026-03-01', [P('a', 900), P('b', 100)]);
  const old = snap('2026-01-01', [P('a', 10), P('old', 50)]);
  const older = snap('2025-12-01', [P('old', 70), P('older', 5)]);
  const pin = pinLayout(latest, [old, older]);
  assert.deepEqual(pin.projects.map(p => [p.slug, p.lines]), [['a', 900], ['b', 100], ['old', 70], ['older', 5]]);
  assert.ok(pin.projects.every(p => !('code' in p)), 'the layout keeps no code');
  assert.deepEqual(pin.months, [{ key: '2026-03', label: 'x', commits: 4 }], 'the strip axis is the latest one');
});

test('the layout is redone only for a new project, a pool that outgrew its place or a new month', () => {
  const pin = pinLayout(snap('2026-03-01', [P('a', 10000), P('b', 100)]));
  assert.equal(relayoutReason(null, snap('2026-03-01', [P('a', 1)])), 'no layout yet');
  assert.equal(relayoutReason(pin, snap('2026-03-02', [P('a', 10500), P('b', 100)])), null, 'a little growth keeps the layout');
  assert.equal(relayoutReason(pin, snap('2026-03-02', [P('a', 10000)])), null, 'a project gone keeps the layout');
  assert.match(relayoutReason(pin, snap('2026-03-02', [P('a', 10000), P('c', 5)])), /new project \(C\)/);
  assert.match(relayoutReason(pin, snap('2026-03-02', [P('a', 16000), P('b', 100)])), /A outgrew/);
  // b is tiny: radiusFor clamps small pools to 16px, so doubling it changes nothing.
  assert.equal(radiusFor(100), radiusFor(200));
  assert.equal(relayoutReason(pin, snap('2026-03-02', [P('a', 10000), P('b', 200)])), null);
  assert.match(relayoutReason(pin, snap('2026-04-01', [P('a', 10000), P('b', 100)])), /new month \(2026-04\)/);
  const busy = snap('2026-03-30', [P('a', 10000), P('b', 100)]); busy.months[0].commits = 40;
  assert.match(relayoutReason(pin, busy), /strip outgrew/);
});

test('a frame keeps the pinned order, sizes and months, and paints the day\'s own sizes', () => {
  const pin = pinLayout(snap('2026-03-01', [P('a', 900), P('b', 400), P('c', 100)]));
  const day = snap('2026-01-15', [P('b', 40, { name: 'B then', code: ['x = 1'] }), P('a', 9, { code: 0 })], { b: { added: 40, removed: 0, commits: 1 } });
  const d = frameData(day, pin);
  assert.deepEqual(d.projects.map(p => [p.slug, p.lines]), [['a', 900], ['b', 400], ['c', 100]], 'layout sizes, layout order');
  assert.equal(d.projects[1].name, 'B then');
  assert.deepEqual(d.projects[1].code, ['x = 1']);
  assert.deepEqual(d.projects[0].code, [], 'a project with no code written paints none');
  assert.deepEqual(d.projects[2].code, []);
  assert.deepEqual(d.links, [['a', 'b', 2]], 'links to projects outside the layout are dropped');
  assert.deepEqual(d.months, pin.months);
  // What paint.js is told to draw: the day's sizes (nothing for c), its focus, its month and signature.
  const o = frameOptions(day);
  assert.deepEqual(o.lines, { b: 40, a: 9 });
  assert.equal(o.quality, 'full');
  assert.equal(frameOptions(day, { quality: 'draft' }).quality, 'draft');
  assert.deepEqual(o.day, day.day);
  assert.equal(o.asOf, '2026-01');
  assert.deepEqual(o.commits, { '2026-01': 4 });
  assert.deepEqual(o.sign, { commit: 'abc1234', date: '2026-01-15' });
  assert.equal(o.today, false);
});

test('a snapshot with no months or day still makes a frame', () => {
  const pin = pinLayout(snap('2026-03-01', [P('a', 900)]));
  const day = { ...snap('2025-08-03', [P('a', 5)]), months: [] }; delete day.day;
  const o = frameOptions(day);
  assert.equal(o.asOf, '2025-08');
  assert.deepEqual(o.commits, { '2025-08': 0 });
  assert.deepEqual(o.day, { date: '2025-08-03', projects: {} }, 'a quiet day: every pool dry');
  assert.equal(frameData(day, pin).projects[0].lines, 900);
});

test('the focus note names the day\'s busiest projects', () => {
  const day = snap('2026-01-15', [P('learn', 10, { name: 'Learn with HAND' }), P('private-work', 10, { name: 'private work' })],
    { learn: { added: 300, removed: 0, commits: 2 }, 'private-work': { added: 500, removed: 9, commits: 1 }, develop: { added: 1, removed: 0, commits: 1 }, hand: { added: 0, removed: 0, commits: 0 } });
  assert.equal(focusNote(day), 'focus: private work · Learn with HAND · Develop');
  assert.equal(focusNote(snap('2026-01-16', [P('a', 1)])), 'a quiet day');
});

test('frame keys change with what the frame shows, and only with that', () => {
  const pin = pinLayout(snap('2026-03-01', [P('a', 900)]));
  const day = snap('2026-01-15', [P('a', 9)], { a: { added: 9, removed: 0, commits: 1 } });
  const a = frameJob('2026-01-15', day, pin), b = frameJob('2026-01-15', structuredClone(day), structuredClone(pin));
  assert.match(a.key, /^[0-9a-f]{16}$/);
  assert.equal(a.key, b.key, 'the same inputs give the same key');
  assert.notEqual(frameJob('2026-01-15', day, pin, { seed: 7 }).key, a.key, 'seed');
  assert.notEqual(frameJob('2026-01-15', day, pin, { quality: 'draft' }).key, a.key, 'quality');
  assert.notEqual(frameJob('2026-01-15', snap('2026-01-15', [P('a', 9)], { a: { added: 1, removed: 0, commits: 1 } }), pin).key, a.key, 'the day\'s focus');
  assert.notEqual(frameJob('2026-01-15', snap('2026-01-15', [P('a', 10)]), pin).key, a.key, 'the day\'s data');
  assert.notEqual(frameJob('2026-01-15', day, pinLayout(snap('2026-03-01', [P('a', 901)]))).key, a.key, 'the layout');
  assert.notEqual(frameKey({ ...a, focus: 'other' }), a.key, 'the pencilled text');
  assert.ok(RENDERER, 'the renderer version is part of the key');
  assert.deepEqual(frameFiles('/f', a), { h: `/f/2026-01-15.${a.key}.jpg`, v: `/f/2026-01-15.${a.key}.v.jpg` });
});

test('only frames of the same days with an older key are stale', () => {
  const jobs = [{ day: '2026-01-01', key: 'aaaaaaaaaaaaaaaa' }, { day: '2026-01-02', key: 'bbbbbbbbbbbbbbbb' }];
  const names = ['2026-01-01.aaaaaaaaaaaaaaaa.jpg', '2026-01-01.aaaaaaaaaaaaaaaa.v.jpg', '2026-01-01.cccccccccccccccc.jpg', '2026-01-02.dddddddddddddddd.v.jpg',
    '2025-12-31.eeeeeeeeeeeeeeee.jpg', 'layout.json', 'stitched.json', 'notes.txt'];
  assert.deepEqual(staleFrames(names, jobs), ['2026-01-01.cccccccccccccccc.jpg', '2026-01-02.dddddddddddddddd.v.jpg']);
});

test('ffmpeg makes a web-safe H.264 file with the last frame held', () => {
  const a = ffmpegArgs({ pattern: '/t/%06d.jpg', out: '/o/x.mp4' });
  const at = k => a[a.indexOf(k) + 1];
  assert.equal(at('-framerate'), '12');
  assert.equal(at('-r'), '12');
  assert.equal(at('-i'), '/t/%06d.jpg');
  assert.equal(at('-c:v'), 'libx264');
  assert.equal(at('-crf'), '22');
  assert.equal(at('-pix_fmt'), 'yuv420p');
  assert.equal(at('-movflags'), '+faststart');
  assert.match(at('-vf'), /tpad=stop_mode=clone:stop_duration=2/);
  assert.ok(a.includes('-an') && a.includes('-y'));
  assert.equal(a[a.length - 1], '/o/x.mp4');
  const b = ffmpegArgs({ pattern: 'p', out: 'o', fps: 24, crf: 28, hold: 3 });
  assert.equal(b[b.indexOf('-framerate') + 1], '24');
  assert.equal(b[b.indexOf('-crf') + 1], '28');
  assert.match(b[b.indexOf('-vf') + 1], /stop_duration=3/);
});

test('a frame folder can be made anywhere', () => {
  const dir = scratch();
  try { mkdirSync(join(dir, 'frames')); assert.deepEqual(listDays(join(dir, 'frames')), []); }
  finally { cleanup(dir); }
});

test('the renderer hash follows the painting code and its imports, and nothing else', () => {
  const dir = scratch();
  try {
    mkdirSync(join(dir, 'js')); mkdirSync(join(dir, 'fonts'));
    writeFileSync(join(dir, 'js', 'paint.js'), "import { a } from './state.js';\nexport const p = 1;\n");
    writeFileSync(join(dir, 'js', 'state.js'), "import { b } from './days.js';\nexport const a = 1;\n");
    writeFileSync(join(dir, 'js', 'days.js'), 'export const b = 1;\n');
    writeFileSync(join(dir, 'js', 'app.js'), 'export const x = 1;\n');
    writeFileSync(join(dir, 'fonts', 'f.woff2'), 'font');
    const h0 = rendererHash(dir);
    assert.match(h0, /^[0-9a-f]{16}$/);
    writeFileSync(join(dir, 'js', 'app.js'), 'export const x = 2;\n');
    assert.equal(rendererHash(dir), h0, 'a module the painting does not import');
    writeFileSync(join(dir, 'js', 'days.js'), 'export const b = 2;\n');
    const h1 = rendererHash(dir);
    assert.notEqual(h1, h0, 'a module imported through another');
    writeFileSync(join(dir, 'fonts', 'f.woff2'), 'font 2');
    assert.notEqual(rendererHash(dir), h1, 'a font');
  } finally { cleanup(dir); }
});

test('the renderer is part of the frame key', () => {
  const pin = pinLayout(snap('2026-03-01', [P('a', 900)]));
  const day = snap('2026-01-15', [P('a', 9)]);
  assert.notEqual(frameJob('2026-01-15', day, pin, { renderer: 'x' }).key, frameJob('2026-01-15', day, pin, { renderer: 'y' }).key);
});

test('a pool dries over a few frames instead of snapping back, and quiet runs fold to three frames', async () => {
  const { wetness, pace, quietDay, DRY } = await import('../scripts/timelapse.mjs');
  const day = (date, projects = {}) => ({ day: { date, projects } });
  const days = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'];
  const snaps = new Map(days.map(d => [d, day(d)]));
  snaps.set('2026-01-01', day('2026-01-01', { kohsi: { added: 5000, removed: 0, commits: 4 } }));
  snaps.set('2026-01-08', day('2026-01-08', { arva: { added: 10, removed: 2, commits: 1 } }));
  const wet = wetness(days, snaps);
  const k = days.map(d => wet.get(d).kohsi || 0);
  assert.ok(k[0] > 0.9 && Math.abs(k[1] - k[0] * DRY) < 0.002 && k[2] < k[1] && k[3] < k[2], 'dries a little each day');
  assert.equal(k[7], 0, 'and is dry after a week');
  assert.ok(wet.get('2026-01-08').arva > 0);
  assert.ok(quietDay(snaps.get('2026-01-03')) && !quietDay(snaps.get('2026-01-01')));
  assert.deepEqual(pace(days, snaps), ['2026-01-01', '2026-01-02', '2026-01-05', '2026-01-07', '2026-01-08'], 'six quiet days: first, middle and last');
  assert.deepEqual(pace(days.slice(0, 3), snaps), days.slice(0, 3), 'two quiet days are both kept');
});
