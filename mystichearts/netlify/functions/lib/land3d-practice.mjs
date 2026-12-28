// A practice preview: the private 3D page tried out with nothing touching the real records.
//
// `scripts/publish-mhh.sh` with DRAFT and PRACTICE=1 puts a file land3d-practice.json into the function's bundle, beside
// land3d-files. When it is there, every call the gate would make to Supabase is answered here instead, from this one
// preview's own Netlify Blobs (a store that belongs to the deploy: another preview has another, the live site none).
// Notes, the door, saves, pictures, renders and their files all work and stay between visits. Nothing falls back to
// Supabase: what is not known here is an error.
//
// How: the stand-ins of the tests (lib/practice/) hold the rules. Their state is one JSON blob each, read, changed and
// written back only if nobody else wrote meanwhile; otherwise it is read and done again. A picture is a blob of its own.
//
// land3d-practice.json: { studio: true, renderKey: "…", owners: ["…"], guests: ["…"], simple: { admin, guest, at } }. All hold in practice only. The first
// three stand in for the env settings (`owners` for LAND3D_OWNERS: none named, nobody can invite); `guests` are the emails a new, still empty preview begins its guest list with. As for every guest,
// an email on the list opens nothing and is sent nothing. `simple` are the two short numbers of the vault door (lib/practice/vault.mjs),
// as salted hashes, never the numbers (scripts/simple-codes.mjs). Without them the preview has the ordinary sign-in page.

import fs from 'node:fs/promises';
import path from 'node:path';
import { makeDoorStandin } from './practice/door.mjs';
import { makeStudioStandin } from './practice/studio.mjs';
import { makeNotesStandin } from './practice/notes.mjs';
import { makeFeedbackStandin } from './practice/feedback.mjs';

const TRIES = 12, BUCKETS = ['land3d-notes', 'land3d-studio'];

// The settings in the first of these folders that has the file, or null when none has. A file that is there and cannot
// be read is an error, never "no practice": a broken preview must not end up on the real records.
export async function findPractice(dirs) {
  for (const dir of dirs) {
    let raw; try { raw = await fs.readFile(path.join(dir, 'land3d-practice.json'), 'utf8'); } catch (err) { if (err.code === 'ENOENT' || err.code === 'ENOTDIR') continue; throw err; }
    const set = JSON.parse(raw), emails = (v) => (Array.isArray(v) ? v : []).filter((e) => typeof e === 'string');
    return { studio: set.studio === true, renderKey: typeof set.renderKey === 'string' ? set.renderKey : '', owners: emails(set.owners).map((e) => e.trim().toLowerCase()), guests: emails(set.guests), feedbackTo: typeof set.feedbackTo === 'string' ? set.feedbackTo : '', simple: ['admin', 'guest', 'at'].every((k) => typeof set.simple?.[k] === 'string') ? set.simple : null };
  }
  return null;
}

// `blobs` is the package @netlify/blobs: put into the preview's bundle by the publish script, asked for only here.
export function makePractice({ refuse, guests = [] }) {
  let ready; const store = () => (ready ||= import('@netlify/blobs').then((m) => m.getDeployStore({ name: 'land3d-practice', consistency: 'strong' })).catch((err) => { ready = null; throw err; }));
  const twins = [makeDoorStandin, makeStudioStandin, makeNotesStandin, makeFeedbackStandin].map((make, i) => ({ make, key: `state/${['door', 'studio', 'notes', 'feedback'][i]}`, has: make().has }));
  const first = (twin) => { const it = twin.make({}); if (it.has('land3d_door_add')) for (const email of guests) it.call('land3d_door_add', { p_email: email, p_by: null }); return structuredClone(it.state); };   // what a preview nobody has used yet begins with

  // A state and its version. When the store gives the content without a version, the version is asked for first and the
  // content after it: if someone writes between the two, the version is the old one and the write below is refused.
  async function read(s, key) {
    const had = await s.getWithMetadata(key, { type: 'json' }); if (!had || had.etag) return had;
    const etag = (await s.list({ prefix: key })).blobs.find((b) => b.key === key)?.etag; if (!etag) throw new Error('practice: the store gave no version');
    return { data: await s.get(key, { type: 'json' }), etag };
  }
  // Written? The package calls every answer but "someone was first" a success, a failure too; a real one names the new
  // version. Without that name, it is looked up.
  async function write(s, key, text, had) {
    const w = await s.set(key, text, had ? { onlyIfMatch: had.etag } : { onlyIfNew: true });
    return w.modified && (!!w.etag || await s.get(key, { type: 'text' }) === text);
  }

  async function call(name, args) {
    const twin = twins.find((t) => t.has(name)); if (!twin) throw refuse(404, 'PGRST202', `practice has no ${name}`);
    const s = await store();
    for (let i = 0; i < TRIES; i++) {
      const had = await read(s, twin.key), before = JSON.stringify(had?.data ?? null), it = twin.make({ state: had?.data ?? first(twin) });
      let out; try { out = it.call(name, args); } catch (err) { if (err.code) throw refuse(400, err.code, err.message); throw err; }
      const after = JSON.stringify(it.state); if (after === before) return out;
      if (await write(s, twin.key, after, had)) return out;
      await new Promise((ok) => setTimeout(ok, 15 + Math.random() * 60 * (i + 1)));   // someone else wrote first
    }
    throw new Error('practice: too busy');
  }

  // In place of the gate's own sb(): the same paths, the same answers.
  async function sb(where, { method = 'GET', body } = {}) {
    const u = new URL(where, 'http://practice.invalid'), json = (v, status = 200) => new Response(JSON.stringify(v ?? null), { status });
    const rpc = u.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]; if (rpc && method === 'POST') return json(await call(rpc, body || {}));
    if (u.pathname === '/rest/v1/land3d_notes') {
      const eq = (k) => { const v = u.searchParams.get(k); return v?.startsWith('eq.') ? v.slice(3) : null; };
      if (method === 'GET') return json(await call('notes_read', { id: eq('id'), house: eq('house'), person: eq('person') }));
      if (method === 'POST') return json(await call('notes_put', { row: body }), 201);
      if (method === 'PATCH' && eq('id')) { await call('notes_patch', { id: eq('id'), change: body }); return new Response(null, { status: 204 }); }
    }
    const file = u.pathname.match(/^\/storage\/v1\/object\/([\w-]+)\/([\w./-]+)$/);
    if (file && BUCKETS.includes(file[1])) {
      const s = await store(), key = `files/${file[1]}/${file[2]}`;
      if (method === 'POST') { await s.set(key, new Blob([body])); return json({}); }
      if (method === 'DELETE') { await s.delete(key); return json({}); }
      if (method === 'GET') { const b = await s.get(key, { type: 'arrayBuffer' }); return b ? new Response(b) : json({}, 404); }
    }
    throw refuse(404, '', `practice does not know ${method} ${u.pathname}`);
  }
  return { sb };
}
