// node --test mystichearts/netlify/tests/land3d-voice.test.mjs
// Speaking a note: the gate's voice route against a stand-in for the transcriber's door (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const SECRET = 'test-secret-test-secret-test-secret-0001';
const DOOR = 'https://door.example.test/words', DOOR_SECRET = 'door-secret-door-secret-door-secret-01';
const WORDS = 'move the blue ladder', MB3 = 3 * 1024 * 1024;
const ON = {
  MH_TODO_PEOPLE: 'Ana:ana@example.org', MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-never-leaves',
  LAND3D_NOTES: '1', LAND3D_VOICE: '1', LAND3D_TRANSCRIBE_URL: DOOR, LAND3D_TRANSCRIBE_SECRET: DOOR_SECRET,
};
function env(over = {}) { for (const k of Object.keys(ON)) delete process.env[k]; for (const [k, v] of Object.entries({ ...ON, ...over })) if (v !== undefined) process.env[k] = v; }
const { default: handler, csp } = await import('../functions/land3d.mjs');

function cookie(email) {
  const payload = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + 3600}`).toString('base64url');
  return `mh_todo=${encodeURIComponent(`${payload}.${crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')}`)}`;
}
const SOUND = new Uint8Array([1, 2, 3, 4, 5]);
const ask = (path, { as = 'ana@example.org', headers = {}, ...init } = {}) => handler(new Request(`https://site.example.test/3dland/api/${path}`, { ...init, headers: { ...(as ? { cookie: cookie(as) } : {}), ...headers } }));
const speak = ({ body = SOUND, type = 'audio/webm;codecs=opus', as, method = 'PUT', headers = {} } = {}) =>
  ask('voice', { as, method, ...(method === 'GET' ? {} : { body }), headers: { ...(type ? { 'content-type': type } : {}), origin: 'https://site.example.test', 'sec-fetch-site': 'same-origin', ...headers } });

// The stand-in door, and everything written to the console while it stands.
async function withDoor(answer, run) {
  const door = { answer, calls: [], log: [] }, real = globalThis.fetch, kept = {};
  globalThis.fetch = async (url, init) => { door.calls.push({ url: String(url), init }); return door.answer(init); };
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { kept[k] = console[k]; console[k] = (...a) => door.log.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); }
  try { return await run(door); } finally { globalThis.fetch = real; Object.assign(console, kept); }
}
const words = () => Response.json({ text: WORDS, ms: 900 });

test('off by default: 404 and voice false unless notes are on, the switch is 1, and the address and the secret are both set', async () => {
  await withDoor(words, async (door) => {
    for (const over of [{ LAND3D_VOICE: undefined }, { LAND3D_VOICE: 'on' }, { LAND3D_TRANSCRIBE_URL: undefined }, { LAND3D_TRANSCRIBE_SECRET: undefined }, { LAND3D_TRANSCRIBE_SECRET: ' ' }, { LAND3D_NOTES: undefined }]) {
      env(over);
      const res = await speak(); assert.equal(res.status, 404, JSON.stringify(over)); assert.deepEqual(Object.keys(await res.json()), ['error']);
      assert.equal((await (await ask('together')).json()).notes.voice, false);
    }
    assert.equal(door.calls.length, 0);
    env(); const raw = await (await ask('together')).text();
    assert.equal(JSON.parse(raw).notes.voice, true); assert.ok(!raw.includes('door'), 'neither the address nor the secret goes to the page');
    assert.ok(!csp().includes('door.example.test'), 'the page itself may not reach the door');
  });
});

test('the words come back, and only the words; the door gets the bytes, their type and the secret', async () => {
  env();
  await withDoor(words, async (door) => {
    for (const type of ['audio/webm', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/mp4; codecs="mp4a.40.2"']) {
      const res = await speak({ type }); assert.equal(res.status, 200, type); assert.deepEqual(await res.json(), { text: WORDS }); assert.equal(res.headers.get('cache-control'), 'no-store');
    }
    const { url, init } = door.calls[1];
    assert.equal(url, DOOR); assert.equal(init.method, 'POST'); assert.deepEqual([...init.body], [...SOUND]); assert.equal(init.redirect, 'error'); assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, { Authorization: `Bearer ${DOOR_SECRET}`, 'Content-Type': 'audio/webm;codecs=opus' }, 'no cookie, no name');
    door.answer = () => Response.json({ text: '', ms: 3 }); assert.deepEqual(await (await speak()).json(), { text: '' }, 'nothing said is an answer');
    const sent = door.calls.length; assert.deepEqual(await (await speak({ body: new Uint8Array(0) })).json(), { text: '' }); assert.equal(door.calls.length, sent, 'an empty recording is not sent on');
    assert.deepEqual(door.log, []);
  });
});

test('signed out, off the list, or from another site: refused, and nothing reaches the door', async () => {
  env();
  await withDoor(words, async (door) => {
    assert.equal((await speak({ as: null })).status, 401);
    assert.equal((await speak({ as: 'eve@example.org' })).status, 403);
    assert.equal((await speak({ headers: { origin: 'https://other.example.test' } })).status, 403);
    assert.equal((await speak({ headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await speak({ method: 'POST' })).status, 405); assert.equal((await speak({ method: 'GET' })).status, 405);
    assert.equal((await ask('voice/more', { method: 'PUT', body: SOUND, headers: { 'content-type': 'audio/webm' } })).status, 404);
    assert.equal(door.calls.length, 0);
  });
});

test('another type is a 415; 3 MB is taken, one byte more is a 413, and so is one the door finds too long', async () => {
  env();
  await withDoor(words, async (door) => {
    for (const type of [null, 'audio/ogg', 'audio/webmx', 'video/webm', 'application/json']) { const res = await speak({ type }); assert.equal(res.status, 415, String(type)); assert.ok((await res.json()).error); }
    assert.equal((await speak({ body: new Uint8Array(MB3 + 1) })).status, 413);
    assert.equal((await speak({ headers: { 'content-length': String(MB3 + 1) } })).status, 413, 'said to be too big: not read');
    assert.equal(door.calls.length, 0);
    assert.equal((await speak({ body: new Uint8Array(MB3) })).status, 200);
    door.answer = () => Response.json({ error: 'long' }, { status: 413 }); assert.equal((await speak()).status, 413);
  });
});

test('a busy door is a 429 that says how many seconds to wait', async () => {
  env();
  await withDoor(null, async (door) => {
    for (const [header, wait] of [['7', 7], [null, 15], ['soon', 15], ['99999', 300]]) {
      door.answer = () => new Response('{}', { status: 429, headers: header ? { 'retry-after': header } : {} });
      const res = await speak(), body = await res.json(); assert.equal(res.status, 429); assert.equal(body.retryAfter, wait); assert.equal(typeof body.error, 'string');
    }
  });
});

test('a door that fails, refuses, is cut off or never answers is a 502, and no word or secret reaches the page or the log', async () => {
  env();
  await withDoor(null, async (door) => {
    const bad = [
      ...[401, 415, 500, 502, 503].map((status) => () => Response.json({ error: WORDS }, { status })),
      () => new Response(`{"text":"${WORDS}`), () => Response.json({ words: WORDS }), () => Response.json(null),
      () => { throw new TypeError(`fetch failed ${WORDS} ${DOOR_SECRET}`); },
      () => { throw new DOMException(WORDS, 'TimeoutError'); },
    ];
    for (const answer of bad) {
      door.answer = answer; const res = await speak(), raw = await res.text();
      assert.equal(res.status, 502); assert.deepEqual(Object.keys(JSON.parse(raw)), ['error']); assert.ok(!raw.includes('ladder') && !raw.includes(DOOR_SECRET));
    }
    assert.equal(door.log.length, bad.length);
    door.answer = words; await speak();
    const log = door.log.join('\n'); assert.ok(!log.includes('ladder') && !log.includes(DOOR_SECRET) && !log.includes('example'));
  });
});
