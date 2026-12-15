import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP_DEFAULT, MAP_MIN, MAP_MAX, PAINT_MIN, SPLIT_W, STEP, BIG_STEP, maxMapWidth, clampMap, mapFromPointer, mapFromKey, splitValues, readStored, writeStored, fit, toCanvasPoint } from '../public/js/layout.js';

test('the map width is clamped to the room the painting leaves', () => {
  assert.equal(maxMapWidth(1400), MAP_MAX);
  assert.equal(maxMapWidth(900), 900 - SPLIT_W - PAINT_MIN);
  assert.equal(maxMapWidth(500), MAP_MIN, 'never below the minimum, even in a tight row');
  assert.equal(clampMap(100, 1400), MAP_MIN);
  assert.equal(clampMap(9999, 1400), MAP_MAX);
  assert.equal(clampMap(400.4, 1400), 400);
  assert.equal(clampMap('nope', 1400), MAP_DEFAULT);
  assert.equal(clampMap(600, 1000), 1000 - SPLIT_W - PAINT_MIN);
});

test('dragging: the map is what lies right of the splitter centre', () => {
  assert.equal(mapFromPointer(1000, 0, 1400), 1400 - 1000 - SPLIT_W / 2);
  assert.equal(mapFromPointer(1390, 0, 1400), MAP_MIN);
  assert.equal(mapFromPointer(10, 0, 1400), MAP_MAX);
  assert.equal(mapFromPointer(1116, 100, 1500), 377, 'a row that does not start at 0');
});

test('keyboard: arrows, page keys, Home and End', () => {
  assert.equal(mapFromKey('ArrowLeft', 330, 1400), 330 + STEP, 'left moves the splitter left: the map grows');
  assert.equal(mapFromKey('ArrowRight', 330, 1400), 330 - STEP);
  assert.equal(mapFromKey('ArrowLeft', 330, 1400, { shift: true }), 330 + BIG_STEP);
  assert.equal(mapFromKey('PageUp', 330, 1400), 330 + BIG_STEP);
  assert.equal(mapFromKey('PageDown', 330, 1400), 330 - BIG_STEP);
  assert.equal(mapFromKey('Home', 330, 1400), MAP_MAX);
  assert.equal(mapFromKey('End', 330, 1400), MAP_MIN);
  assert.equal(mapFromKey('ArrowRight', MAP_MIN, 1400), MAP_MIN, 'stops at the end');
  assert.equal(mapFromKey('a', 330, 1400), null);
});

test('aria values: the painting share, in percent, and they order', () => {
  const v = splitValues(330, 1400);
  assert.equal(v.now, Math.round((1400 - SPLIT_W - 330) / 1400 * 100));
  assert.ok(v.min < v.now && v.now < v.max);
  assert.equal(splitValues(MAP_MIN, 1400).now, v.max);
});

test('stored layout reads back safely', () => {
  assert.deepEqual(readStored(writeStored({ map: 412.6, collapsed: true })), { map: 413, collapsed: true });
  assert.deepEqual(readStored(null), { map: MAP_DEFAULT, collapsed: false });
  assert.deepEqual(readStored('{bad'), { map: MAP_DEFAULT, collapsed: false });
  assert.deepEqual(readStored('{"map":5,"collapsed":"yes"}'), { map: MAP_MIN, collapsed: false });
  assert.deepEqual(readStored('{"map":1e9}'), { map: MAP_MAX, collapsed: false });
});

test('fit keeps the 2400x1560 sheet inside the box', () => {
  const a = 2400 / 1560;
  assert.deepEqual(fit(1000, 400, a), { width: 400 * a, height: 400 });
  const w = fit(600, 900, a);
  assert.equal(w.width, 600); assert.ok(Math.abs(w.height - 390) < 1e-9);
  assert.deepEqual(fit(0, 300, a), { width: 0, height: 0 });
});

test('screen points map to canvas pixels at any sheet size', () => {
  for (const box of [{ left: 0, top: 0, width: 2400, height: 1560 }, { left: 40, top: 90, width: 700, height: 455 }, { left: 12, top: 300, width: 366, height: 237.9 }]){
    const p = toCanvasPoint(box.left + box.width / 2, box.top + box.height / 4, box, 2400, 1560);
    assert.ok(Math.abs(p.x - 1200) < 1e-6 && Math.abs(p.y - 390) < 1e-6, JSON.stringify(box));
  }
});
