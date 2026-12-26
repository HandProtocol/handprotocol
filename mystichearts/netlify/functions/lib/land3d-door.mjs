// Who may come in to the private 3D page (/3dland/), and as what. The codes, the invite, the guest list.
//
//   host   named in LAND3D_OWNERS and on the team list (MH_TODO_PEOPLE). Only hosts invite, keep the guest list and have
//          a code of their own. While LAND3D_OWNERS is unset NOBODY is a host. Comes in with that code, or as before with the
//          emailed link of the team list. Anyone else on the team list comes in by that link and can do none of this.
//   guest  came in with the invite's link and share code. Sees the house and may join the walk. Nothing else.
//
// THE CODE DECIDES, NEVER THE TYPED EMAIL. A guest types an email; it goes on the list for the hosts to read and is
// used for nothing: not for the name others see ("Guest 3"), not for what the guest may do.
//
// The cookie `mh_3d` is this page's own: sent only to /3dland, and signed over a different text than the team list's
// `mh_todo`, so it opens nothing on /todo even when copied into that cookie. It names a version (of a host's code) or
// an invite; when that is replaced, the sign-ins made with it end.
//
// AN INVITE ENDS BY ITSELF after 30 days (migration 075), and with the host who made it when they leave the list.
// Everyone it let in is out with it, and the walk moves to another room.
//
// A PRACTICE PREVIEW has two short numbers besides (`simple`, null everywhere else): one lets an owner in as a host, one
// anybody as a guest, with no invite and no email. Short numbers can be guessed, so wrong tries are counted for the whole
// door as well as for each address, and while either count is full a right one is refused too.
//
// Codes are made by the page, never chosen by a person. A host's code is kept only as a salted scrypt hash and shown once. The share code
// is not kept: it is worked out from the invite's id and MH_TODO_SESSION_SECRET (changing that secret ends every
// sign-in and changes the share code). Tables and limits: migration 075.

import crypto from 'node:crypto';

const COOKIE = 'mh_3d', DAY = 86400;
export const HOST_DAYS = 90, GUEST_DAYS = 30;
const WHO_MAX = 10, INVITE_MAX = 60;   // wrong tries: from one address in 15 minutes; on one invite in an hour, wherever they come from
const SIMPLE_WHO = 5, SIMPLE_ALL = 30;     // the vault door's short numbers: wrong tries from one address in 15 minutes; from everybody together in an hour
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';   // 31: no 0 O 1 I L, which are misread

const secret = () => { const s = process.env.MH_TODO_SESSION_SECRET || ''; if (s.length < 32) throw new Error('MH_TODO_SESSION_SECRET is not set'); return s; };
const mac = (what) => crypto.createHmac('sha256', secret()).update(what);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const inFours = (s) => s.match(/.{1,4}/g).join('-');
export const bare = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');   // spaces, dashes and small letters do not matter

// A host's code is 12 of these, about 59 bits; the page makes it (viewer/door/invite.js).
export const soundCode = (code) => code.length === 12 && [...code].every((x) => LETTERS.includes(x)) && new Set(code).size >= 5;
// 8 letters, about 39 bits, and useless without the link, which carries the invite's own random id.
export function shareCode(invite) {
  let n = BigInt(`0x${mac(`land3d-share|${invite}`).digest('hex')}`), s = '';
  for (let i = 0; i < 8; i++) { s += LETTERS[Number(n % 31n)]; n /= 31n; }
  return inFours(s);
}
const scrypt = (code, salt) => new Promise((ok, no) => crypto.scrypt(bare(code), salt, 32, (err, key) => (err ? no(err) : ok(key.toString('base64url')))));
export async function hashCode(code) { const salt = crypto.randomBytes(16).toString('base64url'); return `${salt}.${await scrypt(code, salt)}`; }
async function isCode(code, hash) { const [salt, key] = String(hash).split('.'); return !!key && same(await scrypt(code, salt), key); }

// --- the cookie ---
function sign(claims, days) {
  const body = Buffer.from(JSON.stringify({ ...claims, x: Math.floor(Date.now() / 1000) + days * DAY })).toString('base64url');
  return cookieOf(`${body}.${mac(`land3d-door|${body}`).digest('base64url')}`, days * DAY);
}
const cookieOf = (value, age) => `${COOKIE}=${value}; Path=/3dland; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
export const NO_COOKIE = cookieOf('', 0);
function claimsOf(req) {
  const raw = String(req.headers.get('cookie') || '').split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`));
  const [body, given, more] = raw ? raw.slice(COOKIE.length + 1).split('.') : [];
  if (!body || !given || more !== undefined || raw.length > 900) return null;
  try {
    if (!same(given, mac(`land3d-door|${body}`).digest('base64url'))) return null;
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Number.isFinite(c.x) && c.x * 1000 > Date.now() ? c : null;
  } catch { return null; }
}

// `sb` is the gate's own way to the database, `allowed(email)` the team list, `hosts()` the emails named as hosts, `fail` its plain refusals.
// `simple()` is the vault door's two short numbers, { admin, guest, at }, as salted hashes; null when there are none. `named(name)`: is it the name of somebody on the team list.
export function makeDoor({ sb, allowed, hosts, simple = () => null, named = () => false, nameOf, json, fail }) {
  const rpc = async (name, body = {}, within) => (await sb(`/rest/v1/rpc/${name}`, { method: 'POST', body, within })).json().catch(() => null);
  const isHost = (email) => allowed(email) && hosts().includes(String(email).toLowerCase());   // nobody named: nobody is one

  // What the door knows. A page is a hundred files, so for files an answer up to 15 seconds old will do; anything
  // under /api/ asks afresh. When the database cannot be asked, the last answer holds for ten minutes, for files only.
  let last = null, asking = null;
  async function read(fresh = false) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
    if (!fresh && last && Date.now() - last.at < 15000) return last.door;
    const ask = async () => {
      let door; try { door = await rpc('land3d_door', {}, 5000); } catch (err) { if (err.db !== 404) throw err; door = null; last = { at: Date.now(), door }; return door; }   // 404: migration 075 is not there, so there are no codes
      if (!door || !Array.isArray(door.codes)) throw new Error('the door gave no answer'); last = { at: Date.now(), door }; return door;
    };
    if (fresh) return ask();
    try { return await (asking ||= ask().finally(() => { asking = null; })); }
    catch (err) { if (last && Date.now() - last.at < 600000) return last.door; throw err; }
  }

  // The invite that lets people in now, or null. The last answer may be minutes old, so its end is looked at here too.
  const inviteOf = (door) => { const i = door?.invite; return i && isHost(i.by) && !(Date.parse(i.until) <= Date.now()) ? i : null; };

  // -> { role: 'host', email } | { role: 'guest', id, name } | null
  // A sound cookie that the last answer does not know may be newer than that answer (this copy of the function asked just
  // before the person came in), so it is asked once more before anybody is turned away.
  async function who(req, fresh) {
    const c = claimsOf(req); if (!c || (c.k === 'h' && !allowed(c.e))) return null;
    if (c.k === 'p') return bySimple(c, fresh);
    return judge(c, await read(fresh)) || (fresh ? null : judge(c, await read(true)));
  }
  // Came in by the vault door: good for as long as that number stands, and for a guest as long as they are on the list.
  const mark = (as) => mac(`land3d-simple|${simple()[as]}`).digest('base64url').slice(0, 22);
  async function bySimple(c, fresh) {
    if (!simple() || !['admin', 'guest'].includes(c.as) || !same(c.v, mark(c.as))) return null;
    if (c.as === 'admin') return isHost(c.e) ? { role: 'host', email: c.e } : null;
    const find = (door) => door?.guests.find((x) => x.id === c.g && x.name), g = find(await read(fresh)) || (fresh ? null : find(await read(true)));
    return g ? { role: 'guest', account: true, id: g.id, name: g.name, email: g.email } : null;
  }
  // Came in with a code once, off the team list since: the page is told, so it can clear what this phone holds.
  const wasHost = (req) => { const c = claimsOf(req); return !!c && c.k === 'h' && !allowed(c.e); };
  function judge(c, door) {
    if (!door) return null;
    if (c.k === 'h') return isHost(c.e) && door.codes.some((k) => k.email === c.e && k.ver === c.v) ? { role: 'host', email: c.e } : null;
    if (c.k !== 'g' || !c.i || inviteOf(door)?.id !== c.i) return null;
    const g = door.guests.find((x) => x.id === c.g); return g ? { role: 'guest', id: g.id, name: `Guest ${g.n}` } : null;
  }

  // For the walk's room. When the database cannot be asked the last answer will do; with none there is no guessing, since
  // a wrong room is a walk alone: the caller answers 500 and the page asks again.
  const now = async () => { let door; try { door = await read(true); } catch (err) { if (!last) throw err; door = last.door; } const i = inviteOf(door); return { open: !!door, invite: i?.id || '', until: Date.parse(i?.until) || Infinity }; };

  // The address a try comes from, as a keyed hash. A home's IPv6 addresses share their first half, so that half is counted.
  function from(req, what = 'from') {
    let ip = req.headers.get('x-nf-client-connection-ip') || 'unknown';
    if (ip.includes(':')) { const [a, b] = ip.toLowerCase().split('::'), left = a.split(':').filter(Boolean); ip = (b === undefined ? left : [...left, ...Array(8).fill('0')]).slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':'); }
    return mac(`land3d-${what}|${ip}`).digest('hex').slice(0, 32);
  }
  const TOO_MANY = 'Too many tries. Wait a while, then try again.';

  // PUT api/enter: the one thing a person who is not signed in may do. { code } a host, { invite, code, email } a guest.
  async function enter(req) {
    const sent = await body(req), code = bare(sent.code).slice(0, 40), guest = sent.invite !== undefined;
    const invite = guest && UUID_RE.test(String(sent.invite)) ? sent.invite : '', email = String(sent.email ?? '').trim().toLowerCase();
    if (guest && (!EMAIL_RE.test(email) || email.length > 254)) throw fail(400, 'Enter your email.');
    if (!code) throw fail(400, guest ? 'Enter the share code.' : 'Enter your code.');
    if (!guest && simple() && /^\d{1,11}$/.test(code)) return enterSimple(req, code, sent);   // a host's own code is 12 long
    // Only an invite that exists has a count of its own. A host's code has none: it cannot be guessed, and a count would let a stranger lock the hosts out.
    const door = await read(true); if (!door) throw fail(404, 'Codes are not switched on for this page yet.');
    const real = !!invite && inviteOf(door)?.id === invite;
    const n = await rpc('land3d_door_try', { p_door: real ? invite : guest ? 'guest' : 'host', p_who: from(req), p_who_max: WHO_MAX, p_door_max: real ? INVITE_MAX : null });
    if (!n) throw fail(429, TOO_MANY);
    if (guest) {
      if (!real || !same(code, bare(shareCode(invite)))) throw fail(403, 'That link and code do not go together. Check the code, or ask for a new invite.');
      const { id, no } = await rpc('land3d_door_join', { p_invite: invite, p_email: email, p_who: from(req) }) || {};
      if (no === 'many') throw fail(429, TOO_MANY);
      if (no === 'full') throw fail(403, 'The guest list is full. Ask your host to remove someone.');
      if (!id) throw fail(403, 'This invite has just ended. Ask for a new one.');
      await rpc('land3d_door_right', { p_id: n }); last = null;
      return json(200, { ok: true }, [sign({ k: 'g', g: id, i: invite }, GUEST_DAYS)]);
    }
    for (const k of door.codes) if (isHost(k.email) && await isCode(code, k.hash)) {
      await rpc('land3d_door_right', { p_id: n });
      return json(200, { ok: true }, [sign({ k: 'h', e: k.email, v: k.ver }, HOST_DAYS)]);
    }
    throw fail(403, 'That code is not right. Check it and try again.');
  }

  // { email, code, name? } at the vault door. THE NUMBER DECIDES what somebody may do; the email says which account, and is
  // written down (land3d_door_visit). Nothing is sent to it and nobody checks it, so an owner's needs the owners' number.
  // An email that is new and no name with it: { name: true }, nobody is in yet, and the page asks what to call them.
  async function enterSimple(req, code, sent) {
    const email = String(sent.email ?? '').trim().toLowerCase(); if (!EMAIL_RE.test(email) || email.length > 254) throw fail(400, 'Enter your email first.');
    const n = await rpc('land3d_door_try', { p_door: 'simple', p_who: from(req), p_who_max: SIMPLE_WHO, p_door_max: SIMPLE_ALL });
    if (!n) throw fail(429, TOO_MANY);
    const as = await isCode(code, simple().admin) ? 'admin' : await isCode(code, simple().guest) ? 'guest' : '', right = () => rpc('land3d_door_right', { p_id: n });
    // One answer for a wrong number and for a number that does not go with this email: which of the two it was is not told.
    if (!as || (as === 'admin') !== allowed(email) || (as === 'admin' && !isHost(email))) throw fail(403, 'That email and code do not go together. Try again.');
    await right();
    if (as === 'admin') {
      await rpc('land3d_door_visit', { p_email: email, p_name: nameOf(email), p_role: 'owner', p_who: from(req) }).catch((err) => console.error('[3dland door] a visit was not written down', err.message));   // the log never keeps an owner out
      return json(200, { ok: true }, [sign({ k: 'p', as, v: mark(as), e: email }, HOST_DAYS)]);
    }
    const name = Array.from(String(sent.name ?? '').replace(/[\p{Cc}\p{Cf}\p{Cs}<>]+/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 40).join('').trim();
    if (name && !/\p{L}/u.test(name)) return json(200, { name: true, say: 'Enter a name with letters in it.' });
    if (name && named(name)) return json(200, { name: true, say: 'One of the hosts has that name. Add your last name.' });
    const { id, no } = await rpc('land3d_door_visit', { p_email: email, p_name: name || null, p_role: 'guest', p_who: from(req) }) || {};
    if (no === 'name') return json(200, { name: true });
    if (no === 'many') throw fail(429, TOO_MANY);
    if (no === 'full') throw fail(403, 'The guest list is full. Ask your host to remove someone.');
    if (!id) throw new Error('the visit was not kept');
    last = null; return json(200, { ok: true }, [sign({ k: 'p', as, v: mark(as), g: id }, HOST_DAYS)]);
  }

  // /3dland/api/door, for hosts only.
  //   GET                 → { invite: { id, code, at, by, until } | null, guests, mine: { at } | null }
  //   PUT …/invite {old}  a new invite; the old link, its share code and the guests it let in are out
  //   PUT …/guest {email} on the list. Nothing is sent and nothing is opened by it
  //   PUT …/forget {id}   off the list, and signed out
  //   PUT …/code {code}   a new code for the person asking, made on their phone (viewer/door/invite.js). An answer lost on a
  //                       weak signal is no harm: the phone still has the code and sends it again
  async function manage(req, rest, email) {
    if (!email || !isHost(email)) throw fail(403, 'Only the hosts of this page can invite people.');
    const [act, more] = rest; if (more !== undefined) throw fail(404, 'Nothing at this address.');
    const show = async (extra = {}, cookies) => {
      const d = await read(true); if (!d) throw fail(404, 'Codes are not switched on for this page yet.');
      const mine = d.codes.find((k) => k.email === email), on = inviteOf(d);
      return json(200, {
        invite: on ? { id: on.id, code: shareCode(on.id), at: Date.parse(on.at), by: nameOf(on.by), until: Date.parse(on.until) } : null,
        guests: d.guests.map((g) => ({ id: g.id, name: g.name || `Guest ${g.n}`, email: g.email, by: g.by ? nameOf(g.by) : '', joined: g.joined ? Date.parse(g.joined) : null, inside: !!on && g.invite === on.id, ...(g.last ? { last: Date.parse(g.last), visits: g.visits } : {}) })),
        mine: mine ? { at: Date.parse(mine.at) } : simple() ? { at: Date.parse(simple().at) } : null, ...extra,   // with the short number nobody needs to make one
      }, cookies);
    };
    if (req.method === 'GET') { if (act) throw fail(405, 'Not that way.'); return show(); }
    if (req.method !== 'PUT') throw fail(405, 'Not that way.');
    const sent = await body(req);
    if (act === 'invite') {
      const now = (await read(true))?.invite, dead = now && !isHost(now.by);   // its maker left: nobody is shown it, so nobody can name it
      await rpc('land3d_door_invite', { p_by: email, p_old: dead ? now.id : UUID_RE.test(String(sent.old)) ? sent.old : null }); return show();
    }
    if (act === 'guest') {
      const add = String(sent.email ?? '').trim().toLowerCase(); if (!EMAIL_RE.test(add) || add.length > 254) throw fail(400, 'That does not look like an email.');
      if (!await rpc('land3d_door_add', { p_email: add, p_by: email })) throw fail(400, 'The list is full. Remove someone first.');
      return show();
    }
    if (act === 'forget') { if (!UUID_RE.test(String(sent.id))) throw fail(400, 'That could not be read.'); await rpc('land3d_door_forget', { p_id: sent.id }); return show(); }
    if (act === 'code') {
      const code = bare(sent.code); if (!soundCode(code)) throw fail(400, 'That could not be read.');
      const ver = await rpc('land3d_door_code', { p_email: email, p_hash: await hashCode(code) });
      if (!ver) throw new Error('the code was not kept');
      return json(200, { ok: true }, [sign({ k: 'h', e: email, v: ver }, HOST_DAYS)]);   // nothing is read again: kept is kept, and it is said. This phone stays in; others that used the old code are out
    }
    throw fail(404, 'Nothing at this address.');
  }

  async function body(req) {
    const text = await req.text(); if (text.length > 4000) throw fail(413, 'That is too much at once.');
    try { const j = JSON.parse(text || '{}'); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch { /* said below */ }
    throw fail(400, 'That did not arrive whole. Try again.');
  }
  const open = async () => { try { return !!await read(); } catch { return false; } };   // are codes switched on (migration 075 applied, database there)
  return { open, who, wasHost, enter, manage, isHost, now, from, forgetCache() { last = null; } };
}
