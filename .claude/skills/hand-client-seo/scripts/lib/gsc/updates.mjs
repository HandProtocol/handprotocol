// Google's own public list of ranking updates (core, spam, …). A comparison
// that spans one of these says little about our work, so the report names it.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const UPDATES_URL = 'https://status.search.google.com/incidents.json';

const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);

// Google lists an update when it is announced, which can be weeks before it is
// released. → the first day it was live, or null when it is only announced.
function released(i) {
  const posts = [].concat(i.updates || [], i.most_recent_update || []).filter((p) => p && p.text);
  if (!posts.length) return day(i.begin);
  const announced = (p) => /^\s*preannounc|scheduled to be released/i.test(p.text);
  const live = posts.filter((p) => !announced(p));
  if (!live.length) return null;
  if (live.length === posts.length) return day(i.begin);
  // Announced first, so "begin" is the day of the announcement.
  // The post that says it is out, else the first one after the announcement.
  const first = [...live].sort((a, b) => String(a.when).localeCompare(String(b.when)))[0];
  const post = live.find((p) => /\breleased\b/i.test(p.text)) || first;
  const said = Date.parse(`${/\bon ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(post.text)?.[1]} UTC`);
  return said ? new Date(said).toISOString().slice(0, 10) : day(post.when) || day(i.begin);
}

// The feed also lists crawling, indexing and serving faults, and updates to
// Discover, which is not web search. Only web ranking updates are kept.
function parseIncidents(json) {
  if (!Array.isArray(json)) return [];
  return json
    .filter((i) => i && typeof i === 'object')
    .filter((i) => {
      const areas = [i.service_name, ...[].concat(i.affected_products || []).map((p) => p && p.title)].filter(Boolean);
      return areas.some((a) => /ranking/i.test(a)) && /\bupdate\b/i.test(i.external_desc || '') && !/\bdiscover\b/i.test(i.external_desc);
    })
    .map((i) => ({ name: String(i.external_desc).replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 120), begin: released(i), end: day(i.end) }))
    .filter((u) => u.begin)
    .sort((a, b) => a.begin.localeCompare(b.begin));
}

const RULES = 3; // raise it when parseIncidents changes what it keeps, so an old cache is dropped

function readCache(file, maxAgeMs, nowMs) {
  try {
    if (!file || !existsSync(file)) return null;
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const age = nowMs - Date.parse(saved.fetchedAt);
    return saved.rules === RULES && Array.isArray(saved.updates) && age >= 0 && age < maxAgeMs ? saved.updates : null;
  } catch {
    return null; // a broken cache is only a reason to ask again
  }
}

// → [{ name, begin, end }], oldest first; [] on any failure, never a throw.
export async function loadUpdates({ fetchImpl = fetch, cacheFile = null, maxAgeHours = 24, now = Date.now() } = {}) {
  const nowMs = new Date(now).getTime();
  const cached = readCache(cacheFile, maxAgeHours * 3600e3, nowMs);
  if (cached) return cached;
  let updates;
  try {
    const res = await fetchImpl(UPDATES_URL, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
    if (!res.ok) return [];
    updates = parseIncidents(await res.json());
  } catch {
    return [];
  }
  // An empty list means the feed changed shape; do not keep that for a day.
  if (cacheFile && updates.length) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true, mode: 0o700 });
      writeFileSync(cacheFile, `${JSON.stringify({ fetchedAt: new Date(nowMs).toISOString(), rules: RULES, updates }, null, 2)}\n`, { mode: 0o600 });
      chmodSync(cacheFile, 0o600);
    } catch {
      // the list is still good without a cache
    }
  }
  return updates;
}

// Updates that touch any day from start to end, both included. No end = still running.
export function overlapping(updates, start, end) {
  if (!start || !end) return [];
  return (updates || []).filter((u) => u.begin <= end && (!u.end || u.end >= start));
}
