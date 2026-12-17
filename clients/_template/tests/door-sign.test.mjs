// Signed publishing: the exact bytes, the three kinds of key, the lock, and an
// approval that cannot be used twice, for something else, or later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import door, { resetLimits } from '../netlify/functions/kohsi.mjs';
import { config } from '../netlify/functions/lib/config.mjs';
import { SECTIONS } from '../netlify/functions/lib/site.mjs';
import { changeHash, signedBytes } from '../netlify/functions/lib/door-sign.mjs';
import { fakeDb, textFields } from './lib/fake-db.mjs';

const TOKEN = crypto.randomBytes(32).toString('base64url');
const P = config.envPrefix;
const [A] = textFields(SECTIONS);
const spki = (k) => k.export({ format: 'der', type: 'spki' }).toString('base64url');
const ed = crypto.generateKeyPairSync('ed25519'), ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), stranger = crypto.generateKeyPairSync('ed25519');
const KEYS = JSON.stringify([
  { id: 'phone', type: 'ed25519', spki: spki(ed.publicKey) }, { id: 'iphone', type: 'p256', spki: spki(ec.publicKey) },
  { id: 'passkey', type: 'webauthn', spki: spki(ec.publicKey), rp_id: 'kohsi.test', origins: ['https://kohsi.test'] },
]);
const call = async (method, path, body) => { const r = await door(new Request(`https://site.test/api/kohsi/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}` }, body: body && JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };
let n = 0;
const key = () => `sign-key-${++n}`;
const run = (name, fn, env = {}) => test(name, async () => {
  const db = fakeDb({ env: { [`${P}_KOHSI_TOKEN`]: TOKEN, [`${P}_PUBLISH_LOCK`]: '1', [`${P}_PUBLISH_KEYS`]: KEYS, ...env } });
  resetLimits();
  try { await fn(db); } finally { db.restore(); }
});
const sha = (b) => crypto.createHash('sha256').update(b).digest();
const b64 = (b) => Buffer.from(b).toString('base64url');

const sign = {
  phone: (bytes) => ({ key: 'phone', sig: b64(crypto.sign(null, bytes, ed.privateKey)) }),
  iphone: (bytes) => ({ key: 'iphone', sig: b64(crypto.sign('sha256', bytes, ec.privateKey)) }),
  webcrypto: (bytes) => ({ key: 'iphone', sig: b64(crypto.sign('sha256', bytes, { key: ec.privateKey, dsaEncoding: 'ieee-p1363' })) }),
  passkey: (bytes, { origin = 'https://kohsi.test', rp = 'kohsi.test', flags = 0x05, type = 'webauthn.get', challenge = b64(sha(bytes)) } = {}) => {
    const client = Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
    const auth = Buffer.concat([sha(rp), Buffer.from([flags, 0, 0, 0, 1])]);
    return { key: 'passkey', sig: b64(crypto.sign('sha256', Buffer.concat([auth, sha(client)]), ec.privateKey)), authenticator_data: b64(auth), client_data_json: b64(client) };
  },
};
const approve = (how, action, change, base, { time = Date.now(), ...o } = {}) => ({ time, ...sign[how](signedBytes({ action, change, base, time }), o) });
const draft = async (text) => (await call('POST', 'draft', { set: { [A.path]: text } })).draft;
const publish = (d, signature, o = {}) => call('POST', 'publish', { draft: d.id, base: d.base, idempotency_key: key(), signature, ...o });
const value = (db) => db.tables.content[0] && db.tables.content[0].value[A.s][A.f];

test('the signed bytes, exactly', () => {
  const change = changeHash({ 'hero.headline': 'Hi' });
  assert.equal(change, crypto.createHash('sha256').update('{"hero.headline":"Hi"}').digest('hex'));
  assert.equal(signedBytes({ action: 'publish', change, base: 'abc', time: 1766000000000 }).toString('utf8'), `kohsi-publish-v1\nsite:${config.slug}\naction:publish\nchange:${change}\nbase:abc\ntime:1766000000000`);
});

run('with the lock on, nothing that comes through the door goes live unsigned', async (db) => {
  const photo = db.photo();
  const d = await draft('No');
  const tries = [publish(d), call('DELETE', `media/${photo.id}`, {}), call('PATCH', `media/${photo.id}`, { alt: 'x' }), call('POST', 'restore', { media: photo.id, idempotency_key: key() }),
    call('POST', 'media', { alt: 'x', idempotency_key: key(), data: Buffer.from('GIF89a\x01\0\x01\0\0\0\0\x2c\0\0\0\0\x01\0\x01\0\0\x02\x01\x44\0\x3b', 'latin1').toString('base64') })];
  for (const r of await Promise.all(tries)) assert.deepEqual([r.status, r.code], [403, 'signature_required']);
  db.tables.revisions.push({ id: 5, kind: 'content', created_at: new Date().toISOString(), snapshot: {} });
  assert.equal((await call('POST', 'restore', { revision: '5', base: d.base, idempotency_key: key() })).code, 'signature_required');
  assert.equal(value(db), undefined);
  assert.deepEqual([db.tables.media.length, db.tables.media[0].alt, db.tables.media[0].removed_at, db.objects.size], [1, 'A photo', null, 1]);
  assert.equal((await call('GET', 'manifest')).capabilities.signing.required, true);
});

for (const how of ['phone', 'iphone', 'webcrypto', 'passkey']) {
  run(`a change signed with ${how} goes live once`, async (db) => {
    const d = await draft(`By ${how}`);
    const r = await publish(d, approve(how, 'publish', d.hash, d.base));
    assert.deepEqual([r.status, r.signed], [200, true], r.error);
    assert.equal(value(db), `By ${how}`);
  });
}

run('a signature for another change, base, action, site time or key, or a damaged one, is refused', async (db) => {
  const d = await draft('Mine');
  const other = await draft('Other');
  const good = approve('phone', 'publish', d.hash, d.base);
  const bad = {
    'another change': approve('phone', 'publish', other.hash, d.base), 'another base': approve('phone', 'publish', d.hash, 'x'), 'another action': approve('phone', 'restore', d.hash, d.base),
    'a moved time': { ...good, time: good.time + 1 }, 'an unknown key': { ...good, key: 'nobody' }, 'no signature': { key: 'phone', time: good.time }, 'a string': 'yes',
    'a stranger': { ...good, sig: b64(crypto.sign(null, signedBytes({ action: 'publish', change: d.hash, base: d.base, time: good.time }), stranger.privateKey)) },
    'the wrong kind of key': { ...good, key: 'iphone' },
    'another origin': approve('passkey', 'publish', d.hash, d.base, { origin: 'https://evil.test' }), 'another rp': approve('passkey', 'publish', d.hash, d.base, { rp: 'evil.test' }),
    'nobody checked': approve('passkey', 'publish', d.hash, d.base, { flags: 0x01 }), 'a registration': approve('passkey', 'publish', d.hash, d.base, { type: 'webauthn.create' }),
    'another challenge': approve('passkey', 'publish', d.hash, d.base, { challenge: b64(sha('x')) }),
  };
  for (const [name, s] of Object.entries(bad)) { const r = await publish(d, s); assert.deepEqual([r.status, r.code], [403, 'bad_signature'], name); }
  for (const time of [Date.now() - 11 * 60000, Date.now() + 3 * 60000]) assert.equal((await publish(d, approve('phone', 'publish', d.hash, d.base, { time }))).code, 'signature_expired');
  assert.equal(value(db), undefined);
  assert.equal((await publish(d, good)).status, 200, 'the refusals did not spend the good one');
});

run('an approval cannot be replayed, even when the page is back where it was', async (db) => {
  const d0 = await draft('Start');
  await publish(d0, approve('phone', 'publish', d0.hash, d0.base));
  const d1 = await draft('Once');
  const time = Date.now();
  const first = await publish(d1, approve('iphone', 'publish', d1.hash, d1.base, { time }));
  assert.equal(first.status, 200);
  const back = (await call('GET', 'revisions')).revisions.find((r) => r.version === d1.base);
  const undo = { revision: back.id, version: back.version };
  assert.equal((await call('POST', 'restore', { revision: back.id, base: first.version, idempotency_key: key(), signature: approve('phone', 'restore', changeHash(undo), first.version) })).status, 200);
  const d2 = await draft('Once');
  assert.deepEqual([d2.base, d2.hash], [d1.base, d1.hash], 'the same change against the same page: the signed bytes are the same');
  // the same signature, and a new signature over the same bytes: one approval, already used
  const r = await publish(d2, approve('iphone', 'publish', d2.hash, d2.base, { time }));
  assert.deepEqual([r.status, r.code], [409, 'signature_replayed']);
  assert.equal(value(db), 'Start');
  assert.equal((await publish(d2, approve('iphone', 'publish', d2.hash, d2.base, { time: time + 1 }))).status, 200);
});

run('photos are approved by their bytes and the photo list they were looking at', async (db) => {
  const photo = db.photo();
  const { media_version: base } = await call('GET', 'content');
  const s = approve('phone', 'media.remove', changeHash({ id: photo.id }), base);
  assert.equal((await call('DELETE', `media/${photo.id}`, { base: 'x', signature: s })).code, 'bad_signature');
  assert.equal((await call('DELETE', `media/${photo.id}`, { base, signature: s })).status, 200);
  await assert.doesNotReject(async () => assert.equal((await call('DELETE', `media/${photo.id}`, { base, signature: s })).status, 409));
});

run('a lock with no readable keys lets nothing through; an unclear value still locks', async () => {
  const d = await draft('x');
  assert.equal((await publish(d)).code, 'signature_required');
  assert.equal((await publish(d, approve('phone', 'publish', d.hash, d.base))).code, 'bad_signature');
}, { [`${P}_PUBLISH_KEYS`]: '[{broken', [`${P}_PUBLISH_LOCK`]: 'yes please' });

run('without the lock a signature is optional, but a wrong one is still refused', async () => {
  const d = await draft('x');
  assert.equal((await publish(d, { key: 'phone', time: Date.now(), sig: 'AAAA' })).code, 'bad_signature');
  assert.deepEqual(await publish(d).then((r) => [r.status, r.signed]), [200, false]);
}, { [`${P}_PUBLISH_LOCK`]: undefined });
