// The rules of the book: what a line may be, what a thing's lines add up to, and what is refused.
//
// The book is a list of lines that only grows. Each line is one person saying one thing about one item: a choice,
// "yes, this one", "not sure yet", a reopening. This file is the single place that says how those lines are read.
// The server runs it before a line is kept; the page runs the very same file to draw what the lines mean, so the two
// can never disagree. It is pure: no clock, no network, nothing of a browser or of a server. It names nobody and
// nothing: ids, keys and values are opaque here.
//
// One copy lives with the page (record/rules.js) and one with the server function (lib/land3d-rules.mjs). They are
// the same bytes; a test compares them.

// ---- the words for every refusal, so the server and the page say the same thing
export const SAY = {
  shape: "That could not be read. It was not sent. Reload the page and try again.",
  role: "Only the owners can do that.",
  agreed: "This is agreed. Reopen it to change it.",
  moved: "This changed a moment ago. Look again.",
  basis: "This changed a moment ago. Look again.",
  noask: "There is nothing waiting for a yes here any more.",
  own: "You have already said yes to this.",
  stale: "You changed this since on your other phone. Yours there is showing.",
  rate: "Too much at once from this phone. Wait a minute.",
  house: "Kept for the other house.",
  old: "This page has been updated. Reload to carry on.",
};

// ---- the kinds of line, who may write each, and the fields its body holds (a "?" marks one that may be absent)
export const KINDS = {
  choice: { roles: ["owner"], idea: true, fields: ["key", "v", "was?", "undo?", "from?"] },
  flip: { roles: ["owner"], idea: true, fields: [] },
  propose: { roles: ["owner"], idea: true, fields: ["frozen", "view", "text?"] },
  yes: { roles: ["owner"], fields: ["d", "basis"] },
  notyet: { roles: ["owner"], fields: ["d", "text?"] },
  withdraw: { roles: ["owner"], fields: ["d"] },
  reopen: { roles: ["owner"], fields: ["d", "text"] },
  blank: { roles: ["owner"], fields: ["seq"], server: true },   // written by the server's own route only, never taken from a batch
};
export const SRC = ["drawn", "worked", "trade", "assumed", "maker", "taped"];   // where a number in a frozen copy came from
export const TEXT_MAX = 140;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, HEX16 = /^[0-9a-f]{16}$/;
export const ITEM = /^(house|fx|ap|cab|room|surf|note|sheet)(:[A-Za-z0-9_.*#-]{1,40}){0,3}$/;
const KEY = /^[A-Za-z0-9_.-]{1,40}$/, VALUE_TEXT = /^[A-Za-z0-9 _.:#/+-]{0,80}$/, SHORT = /^[A-Za-z0-9_.-]{0,16}$/;
const plain = v => !!v && typeof v === "object" && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const fin = (v, max = 1e4) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;
const str = (v, max) => typeof v === "string" && v.length <= max && v === cleanText(v, max);
const keysOf = (o, want) => {   // exactly these fields: every required one present, nothing unknown
  if (!plain(o)) return false; const need = want.filter(f => !f.endsWith("?")), may = want.map(f => f.replace("?", ""));
  return need.every(f => Object.hasOwn(o, f)) && Object.keys(o).every(k => may.includes(k));
};

// Typed words: control characters and the marks that reverse the direction of text are taken out, ends are trimmed,
// and what is left is cut to its length. A line whose words are not already clean is refused, so the page cleans first.
export function cleanText(s, max = TEXT_MAX) {
  return String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ").replace(/ {2,}/g, " ").trim().slice(0, max);
}

// A value of one spot: nothing, a number, a short word from a safe alphabet, or a small plain object of such values.
export function okValue(v, depth = 0) {
  if (v === null) return true; if (typeof v === "number") return fin(v); if (typeof v === "string") return VALUE_TEXT.test(v);
  if (!plain(v) || depth >= 3) return false; const ks = Object.keys(v);
  return ks.length <= 24 && ks.every(k => KEY.test(k) && okValue(v[k], depth + 1));
}

// ---- fingerprints. Not a secret: a way to tell whether two phones are looking at the same thing.
const canon = v => v === null || v === undefined ? "null" : typeof v === "number" ? String(Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 + 0 : 0)
  : typeof v === "string" ? JSON.stringify(v) : typeof v === "boolean" ? String(v) : Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",")}}`;
export const same = (a, b) => canon(a) === canon(b);
export function fp(value) {   // 64-bit FNV-1a over canonical JSON (keys sorted at every depth, numbers to four places), as 16 hex characters
  let h = 0xcbf29ce484222325n; const text = canon(value);
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); for (const b of c < 0x80 ? [c] : c < 0x800 ? [0xc0 | c >> 6, 0x80 | c & 63] : [0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63]) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n); }
  return h.toString(16).padStart(16, "0");
}
// What a frozen copy is "of": the thing, its values, its numbers to a sixteenth, and what it rested on. Words are not
// in it, so a wording fix changes nothing.
export function outOf(item, frozen) {
  return fp({ item, values: frozen?.values ?? {}, nums: (frozen?.nums || []).map(n => [n.id, Math.round(n.v * 16) / 16]), rests: frozen?.rests || [] });
}

// ---- is this line, as a page sent it, one the book can hold?  -> null, or { code }
function okFrozen(item, f) {
  if (!keysOf(f, ["label", "room", "roomName", "trade", "stage", "values", "lines", "nums", "rests", "out", "build", "pv"])) return false;
  if (!str(f.label, 200) || !str(f.roomName, 120) || !str(f.trade, 40) || typeof f.room !== "string" || !/^[A-Za-z0-9_.-]{0,60}$/.test(f.room)) return false;
  if (!Number.isInteger(f.stage) || f.stage < 0 || f.stage > 20 || !Number.isInteger(f.pv) || f.pv < 0 || f.pv > 1e6 || typeof f.build !== "string" || !SHORT.test(f.build)) return false;
  if (!plain(f.values) || !okValue(f.values)) return false;
  if (!Array.isArray(f.lines) || f.lines.length > 40 || !f.lines.every(l => str(l, 200))) return false;
  if (!Array.isArray(f.nums) || f.nums.length > 80 || !f.nums.every(n => keysOf(n, ["id", "what", "v", "unit", "src"]) && typeof n.id === "string" && /^[A-Za-z0-9_.:#-]{1,60}$/.test(n.id) && str(n.what, 200) && fin(n.v, 1e5) && str(n.unit, 12) && SRC.includes(n.src))) return false;
  if (!Array.isArray(f.rests) || f.rests.length > 20 || !f.rests.every(r => keysOf(r, ["item", "vals"]) && typeof r.item === "string" && ITEM.test(r.item) && plain(r.vals) && okValue(r.vals))) return false;
  return typeof f.out === "string" && HEX16.test(f.out) && f.out === outOf(item, f);
}
function okView(v) {
  if (!keysOf(v, ["p", "q", "f", "clip?", "shot?", "layers?", "ui?", "idea"])) return false;
  const nums = (a, n, max) => Array.isArray(a) && a.length === n && a.every(x => fin(x, max));
  if (!nums(v.p, 3, 1e4) || !nums(v.q, 4, 1.001) || !fin(v.f, 180) || (v.idea !== "A" && v.idea !== "B")) return false;
  if (v.clip != null && !nums(v.clip, 2, 1e5)) return false; if (v.shot != null && !(typeof v.shot === "string" && /^[A-Za-z0-9_.:#-]{0,80}$/.test(v.shot))) return false;
  if (v.layers !== undefined && !(plain(v.layers) && Object.keys(v.layers).length <= 40 && Object.entries(v.layers).every(([k, b]) => KEY.test(k) && typeof b === "boolean"))) return false;
  if (v.ui !== undefined) { const u = v.ui, word = x => x == null || (typeof x === "string" && /^[A-Za-z0-9_.:#-]{0,60}$/.test(x)), flag = x => x === undefined || typeof x === "boolean";
    if (!keysOf(u, ["step?", "room?", "item?", "rough?", "above?"]) || !word(u.step) || !word(u.room) || !word(u.item) || !flag(u.rough) || !flag(u.above)) return false; }
  return true;
}
export function checkLine(line, role) {
  const no = { code: "shape" };
  if (!keysOf(line, ["id", "kind", "item", "idea", "body", "walk?", "phoneAt?", "build?"])) return no;
  if (typeof line.id !== "string" || !UUID.test(line.id) || typeof line.kind !== "string" || !Object.hasOwn(KINDS, line.kind)) return no;
  const K = KINDS[line.kind]; if (K.server) return no; if (!K.roles.includes(role)) return { code: "role" };
  if (typeof line.item !== "string" || (line.kind === "flip" ? line.item !== "" : !ITEM.test(line.item))) return no;
  if (K.idea ? line.idea !== "A" && line.idea !== "B" : line.idea !== "") return no;
  if (line.walk !== undefined && !(typeof line.walk === "string" && SHORT.test(line.walk))) return no;
  if (line.build !== undefined && !(typeof line.build === "string" && SHORT.test(line.build))) return no;
  if (line.phoneAt !== undefined && !(Number.isInteger(line.phoneAt) && line.phoneAt >= 0 && line.phoneAt < 1e14)) return no;
  const b = line.body; if (!keysOf(b, K.fields)) return no;
  const id = v => typeof v === "string" && UUID.test(v), text = (v, min = 0) => v === undefined ? min === 0 : str(v, TEXT_MAX) && v.length >= min;
  switch (line.kind) {
    case "choice": return typeof b.key === "string" && KEY.test(b.key) && okValue(b.v) && (b.was === undefined || okValue(b.was)) && (b.undo === undefined || id(b.undo)) && (b.from === undefined || b.from === "before") ? null : no;
    case "flip": return null;
    case "propose": return okFrozen(line.item, b.frozen) && okView(b.view) && text(b.text) ? null : no;
    case "yes": return id(b.d) && typeof b.basis === "string" && HEX16.test(b.basis) ? null : no;
    case "notyet": return id(b.d) && text(b.text) ? null : no;
    case "withdraw": return id(b.d) ? null : no;
    case "reopen": return id(b.d) && text(b.text, 1) ? null : no;
    default: return no;
  }
}

// ---- the life of one thing. Lines of one item in seq order: every line that is not a choice, and any choices.
// A line here is as the server returns it: { seq, id, at, pk, by, kind, item, idea, body }.
const fresh = () => ({ state: "open", ask: null, agreed: [], reopened: [], blanks: [], newest: 0 });
function step(st, l) {
  if (!l || typeof l.kind !== "string") return st; const b = l.body || {}; if (l.seq > st.newest) st.newest = l.seq;
  const words = b.blanked ? { blanked: true } : b.text !== undefined ? { text: b.text } : {}, ask = st.ask, locked = st.state === "agreed";
  const settle = () => {   // every owner named on the proposal has said yes: agreed
    const a = st.ask; if (!a || !a.owners.length || !a.owners.every(pk => a.yes.includes(pk))) return;
    st.agreed.push({ n: st.agreed.length + 1, d: a.d, at: l.at, seq: l.seq, by: [...a.yes], frozen: a.frozen, view: a.view, ...(a.blanked ? { blanked: true } : a.text !== undefined ? { text: a.text } : {}) });
    st.ask = null; st.state = "agreed";
  };
  if (l.kind === "propose") {
    if (locked) return st; const out = b.frozen?.out, owners = Array.isArray(b.owners) ? b.owners.filter(pk => typeof pk === "string") : [];
    if (ask && out === ask.out) { if (l.pk !== ask.by && ask.owners.includes(l.pk) && !ask.yes.includes(l.pk)) { ask.yes.push(l.pk); delete ask.notyet[l.pk]; settle(); } return st; }   // both tapped at once on the same thing: the second is the yes
    st.ask = { d: l.id, by: l.pk, idea: l.idea, seq: l.seq, at: l.at, out, frozen: b.frozen, view: b.view, ...words, owners, yes: owners.includes(l.pk) ? [l.pk] : [], notyet: {} }; st.state = "asked"; settle();
  } else if (l.kind === "choice") {
    if (ask && l.pk === ask.by && l.idea === ask.idea && l.seq > ask.seq) { st.ask = null; st.state = "open"; }   // the asker changed their own mind: the proposal no longer stands
  } else if (l.kind === "withdraw") {
    if (ask && l.pk === ask.by && b.d === ask.d) { st.ask = null; st.state = "open"; }
  } else if (l.kind === "yes") {
    if (ask && b.d === ask.d && b.basis === ask.out && ask.owners.includes(l.pk) && !ask.yes.includes(l.pk)) { ask.yes.push(l.pk); delete ask.notyet[l.pk]; settle(); }
  } else if (l.kind === "notyet") {
    if (ask && b.d === ask.d && !ask.yes.includes(l.pk)) ask.notyet[l.pk] = { ...words, at: l.at, seq: l.seq };
  } else if (l.kind === "reopen") {
    if (locked && b.d === st.agreed.at(-1).d) { st.state = "open"; st.reopened.push({ d: b.d, by: l.pk, at: l.at, seq: l.seq, ...words }); }
  } else if (l.kind === "blank") {
    st.blanks.push({ seq: b.seq, by: l.pk, at: l.at });
  }
  return st;
}
export function itemState(lines) { const st = fresh(); for (const l of [...lines].sort((a, b) => a.seq - b.seq)) step(st, l); return st; }

// A person's present pick for one spot: their newest choice for it; but when the thing has been agreed since that
// choice, the agreed value (in both ideas). `choice` is that person's newest choice line for the idea and spot, or null.
// -> { v, seq, agreed? } or null when they have none.
export function pickOf(st, choice, key) {
  const a = st?.agreed?.at(-1), mine = choice ? { v: choice.body?.v ?? null, seq: choice.seq } : null;
  if (a && (!mine || mine.seq < a.seq) && plain(a.frozen?.values) && Object.hasOwn(a.frozen.values, key)) return { v: a.frozen.values[key], seq: a.seq, agreed: true };
  return mine;
}

// ---- may this line be added now?  who = { pk, role, owners: [pk] }; pick = pickOf(...) for a choice (leave it out
// to skip the check that a late choice does not replace its writer's newer one).  -> null, or { code }
export function precheck(line, st, who, pick) {
  const b = line.body || {}, ask = st.ask;
  switch (line.kind) {
    case "choice": if (st.state === "agreed") return { code: "agreed" }; return pick !== undefined && !same(b.was ?? null, pick?.v ?? null) ? { code: "stale" } : null;
    case "propose": return st.state === "agreed" ? { code: "agreed" } : null;
    case "yes": return !ask || b.d !== ask.d ? { code: "noask" } : b.basis !== ask.out ? { code: "basis" } : ask.yes.includes(who.pk) ? { code: "own" } : !ask.owners.includes(who.pk) ? { code: "role" } : null;
    case "notyet": return !ask || b.d !== ask.d ? { code: "noask" } : null;
    case "withdraw": return !ask || b.d !== ask.d ? { code: "noask" } : ask.by !== who.pk ? { code: "role" } : null;
    case "reopen": return st.state === "agreed" && b.d === st.agreed.at(-1).d ? null : { code: "moved" };
    default: return null;
  }
}

// ---- the whole book, folded: every line in seq order to the house as it stands.
// { head, people: { [pk]: { name, role, showing } }, picks: { [pk]: { A: { [item|key]: { v, seq, at, id } }, B: {} } },
//   items: { [item]: state as itemState gives it }, agreedCount }
// Each agreement also gets `no`: its place among all agreements of the house, from 1. It can never change, because
// the book only grows. opts.renamed = { oldItem: newItem } is applied to every line's item first.
export function fold(lines, opts = {}) {
  const renamed = opts.renamed || {}, out = { head: 0, people: {}, picks: {}, items: {}, agreedCount: 0 }, make = () => Object.create(null);
  out.people = make(); out.picks = make(); out.items = make();
  for (const raw of [...lines].sort((a, b) => a.seq - b.seq)) {
    const l = Object.hasOwn(renamed, raw.item) ? { ...raw, item: renamed[raw.item] } : raw; if (l.seq > out.head) out.head = l.seq;
    if (typeof l.pk === "string") { const p = out.people[l.pk] ||= { name: "", role: "", showing: "A" }; if (l.by) p.name = l.by; if (l.role) p.role = l.role; if (l.kind === "flip" && (l.idea === "A" || l.idea === "B")) p.showing = l.idea; }
    if (l.kind === "flip" || typeof l.item !== "string" || !l.item) continue;
    const st = out.items[l.item] ||= fresh(), was = st.agreed.length, locked = st.state === "agreed";
    if (l.kind === "choice" && !locked && (l.idea === "A" || l.idea === "B") && typeof l.body?.key === "string") {
      const mine = out.picks[l.pk] ||= { A: make(), B: make() }; mine[l.idea][l.item + "|" + l.body.key] = { v: l.body.v ?? null, seq: l.seq, at: l.at, id: l.id };
    }
    step(st, l); if (st.agreed.length > was) st.agreed.at(-1).no = ++out.agreedCount;
  }
  return out;
}
