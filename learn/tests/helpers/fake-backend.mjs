// A faked global fetch standing in for Supabase REST (PostgREST), the
// rate_take RPC, Telegram and Resend. No network, no real secrets: every
// env value below is an obvious fake. Any other URL is recorded and throws.

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCjs } from './load-cjs.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './pre-switch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../../..');
export const API_FILE = path.join(REPO, 'netlify/functions/learn-api.js');

export const FAKE_ENV = {
  SUPABASE_URL: 'https://fake-project.supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'fake-service-role-key',
  LEARN_SESSION_SECRET: 'fake-session-secret',
  LEARN_COACH_PASSWORD: 'fake-coach-password',
  TELEGRAM_BOT_TOKEN: 'fake-bot-token',
  FORUM_GROUP_ID: '-1000000000000',
  ALERTS_TOPIC_ID: '11',
  ACTIVITY_TOPIC_ID: '22',
  RESEND_API_KEY: 're_fake_key',
  EMAIL_FROM: 'HAND Test <test@handprotocol.org>',
  EMAIL_TO_OPS: 'ops-test@handprotocol.org',
  EMAIL_DAILY_CAP: '1000',
};
const CLEARED_ENV = ['DEMOS_PITCH_PASSWORD'];

// Mirrors course_progress_status_check (migration 064); migration.test.mjs keeps them equal.
export const STATUS_CHECK = ['in_progress', 'complete', 'stuck', 'skipped'];

// How Postgres prints jsonb (a space after ':' and ','), written separately
// from core.jsonbBytes so the fake checks the API's cap independently.
function jsonbText(v) {
  if (Array.isArray(v)) return `[${v.map(jsonbText).join(', ')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${jsonbText(x)}`).join(', ')}}`;
  }
  return JSON.stringify(v);
}

function nowIso() {
  return new Date().toISOString();
}

function defaultsFor(table, seq) {
  const now = nowIso();
  switch (table) {
    case 'course_learners':
      return {
        id: crypto.randomUUID(), created_at: now, last_seen_at: now, mode: 'solo',
        course_key: 'claude-code-101', graduated_at: null, notes: null, session_version: 0,
      };
    case 'course_progress':
      return {
        id: crypto.randomUUID(), course_key: 'claude-code-101', status: 'in_progress',
        checkpoint: null, updated_at: now,
      };
    case 'course_pins':
      return {
        id: crypto.randomUUID(), course_key: 'claude-code-101', title: null, note: null,
        created_at: now, resolved_at: null,
      };
    case 'course_events':
      return { id: seq, created_at: now, lesson_key: null, detail: null };
    case 'course_enrollments':
      return {
        door: null, baseline: null, baseline_at: null, started_at: now, graduated_at: null, updated_at: now,
      };
    case 'course_agent_tokens':
      return { id: crypto.randomUUID(), label: null, created_at: now, last_used_at: null, revoked_at: null };
    case 'course_oauth_clients':
      return { name: '', cached_until: null, ip_hash: null, created_at: now, last_used_at: null };
    case 'course_oauth_codes':
      return { label: null, used_at: null, grant_id: null, created_at: now };
    case 'course_achievements':
      return { note: null, created_at: now };
    case 'course_stuck':
      return {
        id: crypto.randomUUID(), section: null, reason: null, doing: null, happened: null, tried: null, last_answer: null,
        created_at: now, first_response_at: null, resolved_at: null, resolved_by: null,
      };
    case 'course_followups':
      return { id: crypto.randomUUID(), kind: 'reached_out', note: null, created_at: now };
    case 'course_clearances':
      return { id: crypto.randomUUID(), given_by: null, note: null, created_at: now, revoked_at: null };
    case 'course_invites':
      return {
        id: crypto.randomUUID(), clears: [], inviter_label: null, invitee_name: null,
        created_at: now, sent_at: null, expires_at: new Date(Date.now() + 14 * 86400000).toISOString(),
        joined_at: null, joined_learner_id: null, revoked_at: null,
      };
    case 'course_invite_blocks':
      return { created_at: now };
    case 'course_help':
      return { back_on: null, note: null, changed_by: null, changed_at: now };
    default:
      throw new Error(`fake supabase: unknown table ${table}`);
  }
}

function parseQuery(search) {
  const params = new URLSearchParams(search);
  const filters = [];
  let select = null;
  let order = null;
  let limit = null;
  let offset = 0;
  let onConflict = null;
  for (const [k, v] of params) {
    if (k === 'select') select = v;
    else if (k === 'order') order = v;
    else if (k === 'limit') limit = Number(v);
    else if (k === 'offset') offset = Number(v);
    else if (k === 'on_conflict') onConflict = v.split(',');
    else if (v.startsWith('eq.')) filters.push([k, v.slice(3)]);
    else if (v.startsWith('in.(') && v.endsWith(')')) filters.push([k, { in: v.slice(4, -1).split(',').filter(Boolean) }]);
    else if (v === 'is.null') filters.push([k, { isNull: true }]);
    else if (v === 'not.is.null') filters.push([k, { notNull: true }]);
    else if (v.startsWith('gte.')) filters.push([k, { gte: v.slice(4) }]);
    else if (v.startsWith('lt.')) filters.push([k, { lt: v.slice(3) }]);
    else throw new Error(`fake supabase: unsupported filter ${k}=${v}`);
  }
  return { filters, select, order, limit, offset, onConflict };
}

function matches(row, filters) {
  return filters.every(([k, v]) => {
    // col->>field: a text field inside a jsonb column.
    const path = k.split('->>');
    const cell = path.length === 2 ? (row[path[0]] && row[path[0]][path[1]] != null ? String(row[path[0]][path[1]]) : null) : row[k];
    if (v && v.in) return v.in.includes(String(cell));
    if (v && v.isNull) return cell == null;
    if (v && v.notNull) return cell != null;
    if (v && v.gte !== undefined) return cell != null && String(cell) >= v.gte;
    if (v && v.lt !== undefined) return cell != null && String(cell) < v.lt;
    return String(cell) === v;
  });
}

function project(row, select) {
  if (!select || select === '*') return { ...row };
  const out = {};
  for (const col of select.split(',')) out[col] = row[col] === undefined ? null : row[col];
  return out;
}

function respond(status, body) {
  if (status === 204) return new Response(null, { status });
  const text = body === undefined ? '' : JSON.stringify(body);
  return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
}

export function createBackend() {
  const backend = {
    // Delete a table (delete backend.tables.course_enrollments) to play a
    // database where migration 064 has not been applied yet.
    tables: {
      course_learners: [], course_progress: [], course_pins: [], course_events: [], course_enrollments: [],
      // Migration 066; delete one to play a database without it.
      course_agent_tokens: [], course_achievements: [],
      // Migration 067; delete one (and set no067Columns) to play a database without it.
      course_stuck: [], course_followups: [],
      // Migration 069; delete them (and set no069Columns) to play a database without it.
      course_clearances: [], course_invites: [], course_invite_blocks: [],
      // The help switch (in 069 too): one row, or none (reads as unknown).
      course_help: [],
      // Migration 068 (sign-in from a learner's own app) is absent by default,
      // as it is until HAND opens that door: add course_oauth_clients and
      // course_oauth_codes to play a database that has it.
    },
    // Migration 069's columns (course_learners.email_verified_at,
    // course_enrollments.cert_id), missing when true.
    no069Columns: false,
    // Migration 067's course_enrollments columns, missing when true.
    no067Columns: false,
    telegram: [],
    emails: [],
    rateCalls: [],
    countCalls: [],
    restCalls: [],
    unexpected: [],
    // (bucket, key, windowSeconds, limit) => true (allowed) | false (over limit)
    //   | 'error' (rate_take answers 500) | 'throw' (network down)
    rate: () => true,
    // command.rate_count (migration 066): (bucket, key, windowSeconds) =>
    // a number | 'error' | 'throw' | 'missing' (066 not applied). null: the
    // allowed rate_take hits recorded so far for (bucket, key), like the table.
    rateCount: null,
    // (method, table) => status code to fail with, or null
    failRest: () => null,
    // PostgREST's max-rows: a read returns at most this many rows.
    maxRows: Infinity,
    eventSeq: 1,
  };

  function checkRow(table, row) {
    if (table === 'course_progress' && !STATUS_CHECK.includes(row.status)) {
      return respond(400, { code: '23514', message: `status check violated: ${row.status}` });
    }
    // The course_enrollments checks from migration 064.
    if (table === 'course_enrollments') {
      if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(row.course_key)) {
        return respond(400, { code: '23514', message: 'course_enrollments course_key check violated' });
      }
      if (row.door != null && !/^[a-z][a-z0-9-]{0,30}$/.test(row.door)) {
        return respond(400, { code: '23514', message: 'course_enrollments door check violated' });
      }
      if (row.baseline != null && Buffer.byteLength(jsonbText(row.baseline)) > 8192) {
        return respond(400, { code: '23514', message: 'course_enrollments baseline check violated' });
      }
    }
    // The migration 066 checks.
    if (table === 'course_achievements') {
      if (!['agent', 'site', 'coach'].includes(row.source)) {
        return respond(400, { code: '23514', message: 'course_achievements source check violated' });
      }
      if (row.note != null && [...String(row.note)].length > 500) {
        return respond(400, { code: '23514', message: 'course_achievements note check violated' });
      }
    }
    // The migration 069 checks.
    if (table === 'course_clearances' && !['admin', 'invite'].includes(row.source)) {
      return respond(400, { code: '23514', message: 'course_clearances source check violated' });
    }
    if (table === 'course_clearances' && row.note != null && [...String(row.note)].length > 300) {
      return respond(400, { code: '23514', message: 'course_clearances note check violated' });
    }
    if (table === 'course_invites') {
      if (!/^[0-9a-f]{64}$/.test(String(row.token_hash))) return respond(400, { code: '23514', message: 'course_invites token_hash check violated' });
      if (row.email !== String(row.email).toLowerCase()) return respond(400, { code: '23514', message: 'course_invites email check violated' });
      if (!['admin', 'kohsi'].includes(row.invited_by)) return respond(400, { code: '23514', message: 'course_invites invited_by check violated' });
      if ((row.clears || []).length > 10) return respond(400, { code: '23514', message: 'course_invites_clears_check violated' });
      if (row.invitee_name != null && [...String(row.invitee_name)].length > 60) return respond(400, { code: '23514', message: 'course_invites invitee_name check violated' });
    }
    if (table === 'course_help') {
      if (row.id !== true || !['open', 'paused'].includes(row.state)) return respond(400, { code: '23514', message: 'course_help check violated' });
      if (row.note != null && [...String(row.note)].length > 200) return respond(400, { code: '23514', message: 'course_help note check violated' });
    }
    if (table === 'course_invite_blocks' && !/^[0-9a-f]{64}$/.test(String(row.address_hash))) {
      return respond(400, { code: '23514', message: 'course_invite_blocks address_hash check violated' });
    }
    if (table === 'course_agent_tokens' && !/^[0-9a-f]{64}$/.test(String(row.token_hash))) {
      // Not a database rule: the fake insists only a SHA-256 hex is ever stored.
      return respond(400, { code: 'FAKE', message: 'fake: token_hash is not a sha256 hex' });
    }
    return null;
  }

  function rest(method, table, search, headers, rawBody) {
    backend.restCalls.push({ method, table, search });
    const forced = backend.failRest(method, table);
    if (forced) return respond(forced, { message: 'forced failure' });

    const rows = backend.tables[table];
    if (!rows) {
      return respond(404, {
        code: 'PGRST205',
        message: `Could not find the table 'command.${table}' in the schema cache`,
      });
    }
    const q = parseQuery(search);
    const prefer = String(headers.Prefer || '');
    // A database without migration 067: its enrollment columns are unknown.
    if (backend.no067Columns && table === 'course_enrollments') {
      const cols = ['intent', 'plan', 'review'];
      const asked = (q.select || '').split(',');
      const written = rawBody ? Object.keys([].concat(JSON.parse(rawBody))[0] || {}) : [];
      const bad = cols.find((c) => asked.includes(c) || written.includes(c));
      if (bad) {
        return method === 'GET'
          ? respond(400, { code: '42703', message: `column course_enrollments.${bad} does not exist` })
          : respond(400, { code: 'PGRST204', message: `Could not find the '${bad}' column of 'course_enrollments' in the schema cache` });
      }
    }

    // A database without migration 069: its two new columns are unknown.
    if (backend.no069Columns && (table === 'course_learners' || table === 'course_enrollments')) {
      const col = table === 'course_learners' ? 'email_verified_at' : 'cert_id';
      const asked = (q.select || '').split(',');
      const written = rawBody ? Object.keys([].concat(JSON.parse(rawBody))[0] || {}) : [];
      if (asked.includes(col) || written.includes(col)) {
        return method === 'GET'
          ? respond(400, { code: '42703', message: `column ${table}.${col} does not exist` })
          : respond(400, { code: 'PGRST204', message: `Could not find the '${col}' column of '${table}' in the schema cache` });
      }
    }

    // A count (Prefer: count=exact on a HEAD): no rows, the total in
    // Content-Range, as PostgREST answers it.
    if (method === 'HEAD') {
      const n = rows.filter((r) => matches(r, q.filters)).length;
      return new Response(null, { status: 200, headers: { 'Content-Range': prefer.includes('count=exact') ? `*/${n}` : '*/*' } });
    }

    if (method === 'GET') {
      let out = rows.filter((r) => matches(r, q.filters));
      if (q.order) {
        // One or more col.asc|desc terms, the first deciding first.
        const terms = q.order.split(',').map((t) => t.split('.'));
        out = out.slice().sort((a, b) => {
          for (const [col, dir] of terms) {
            const c = a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0;
            if (c) return dir === 'desc' ? -c : c;
          }
          return 0;
        });
      }
      // Real PostgREST caps every read at max-rows (1000 on Supabase) and
      // says nothing; backend.maxRows plays that cap.
      const cap = Math.min(q.limit == null ? Infinity : q.limit, backend.maxRows);
      out = out.slice(q.offset, q.offset + cap);
      return respond(200, out.map((r) => project(r, q.select)));
    }

    if (method === 'POST') {
      const body = JSON.parse(rawBody);
      const list = Array.isArray(body) ? body : [body];
      const written = [];
      for (const input of list) {
        if (table === 'course_learners') {
          const dup = rows.find((r) => r.email.toLowerCase() === String(input.email).toLowerCase());
          if (dup) return respond(409, { code: '23505', message: 'duplicate email' });
        }
        // The 069 unique indexes: one live clearance per learner and course,
        // one open invite per email_norm, token_hash and the block hash.
        if (table === 'course_clearances' && !q.onConflict &&
            rows.some((r) => r.learner_id === input.learner_id && r.course_key === input.course_key && !r.revoked_at)) {
          return respond(409, { code: '23505', message: 'duplicate key value violates unique constraint "course_clearances_live_key"' });
        }
        if (table === 'course_invites' && rows.some((r) => r.token_hash === input.token_hash ||
            (r.email_norm === input.email_norm && !r.joined_at && !r.revoked_at))) {
          return respond(409, { code: '23505', message: 'duplicate key value violates unique constraint "course_invites_open_key"' });
        }
        if (table === 'course_agent_tokens' && rows.some((r) => r.token_hash === input.token_hash)) {
          return respond(409, { code: '23505', message: 'duplicate token_hash' });
        }
        // The course_agent_tokens_cap trigger (migration 066; migration-066.test
        // keeps the number equal to the app's).
        if (table === 'course_agent_tokens' &&
            rows.filter((r) => r.learner_id === input.learner_id && !r.revoked_at).length >= 5) {
          return respond(400, { code: 'P0001', message: 'course_agent_tokens_cap: at most 5 live tokens per learner' });
        }
        const existing = q.onConflict
          ? rows.find((r) => q.onConflict.every((c) => String(r[c]) === String(input[c])))
          : null;
        if (existing) {
          if (prefer.includes('ignore-duplicates')) continue;
          if (!prefer.includes('merge-duplicates')) {
            return respond(409, { code: '23505', message: 'duplicate key' });
          }
          const next = { ...existing, ...input };
          const bad = checkRow(table, next);
          if (bad) return bad;
          Object.assign(existing, input);
          written.push(existing);
        } else {
          const row = { ...defaultsFor(table, backend.eventSeq), ...input };
          if (table === 'course_events') backend.eventSeq += 1;
          const bad = checkRow(table, row);
          if (bad) return bad;
          rows.push(row);
          written.push(row);
        }
      }
      if (prefer.includes('return=representation')) return respond(201, written);
      return respond(201);
    }

    if (method === 'PATCH') {
      const patch = JSON.parse(rawBody);
      const hit = rows.filter((row) => matches(row, q.filters));
      for (const r of hit) Object.assign(r, patch);
      if (prefer.includes('return=representation')) return respond(200, hit.map((r) => ({ ...r })));
      return respond(204);
    }

    if (method === 'DELETE') {
      const kept = rows.filter((row) => !matches(row, q.filters));
      rows.splice(0, rows.length, ...kept);
      return respond(204);
    }

    return respond(405, { message: `unsupported ${method}` });
  }

  backend.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method || 'GET').toUpperCase();
    const headers = init.headers || {};

    if (u.origin === FAKE_ENV.SUPABASE_URL) {
      if (u.pathname === '/rest/v1/rpc/rate_take') {
        const b = JSON.parse(init.body);
        backend.rateCalls.push({
          bucket: b.p_bucket, key: b.p_key, window: b.p_window_seconds, limit: b.p_limit,
        });
        const verdict = backend.rate(b.p_bucket, b.p_key, b.p_window_seconds, b.p_limit);
        backend.rateCalls[backend.rateCalls.length - 1].allowed = verdict === true;
        if (verdict === 'throw') throw new TypeError('fetch failed (fake network down)');
        if (verdict === 'error') return respond(500, { message: 'fake rate_take error' });
        return respond(200, verdict === true);
      }
      if (u.pathname === '/rest/v1/rpc/rate_count') {
        const b = JSON.parse(init.body);
        backend.countCalls.push({ bucket: b.p_bucket, key: b.p_key, window: b.p_window_seconds });
        const n = backend.rateCount
          ? backend.rateCount(b.p_bucket, b.p_key, b.p_window_seconds)
          : backend.rateCalls.filter((c) => c.bucket === b.p_bucket && c.key === b.p_key && c.allowed).length;
        if (n === 'throw') throw new TypeError('fetch failed (fake network down)');
        if (n === 'error') return respond(500, { message: 'fake rate_count error' });
        if (n === 'missing') return respond(404, { code: 'PGRST202', message: 'Could not find the function command.rate_count in the schema cache' });
        return respond(200, n);
      }
      const m = u.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
      if (m) return rest(method, m[1], u.search, headers, init.body);
    }
    if (u.origin === 'https://api.telegram.org') {
      backend.telegram.push(JSON.parse(init.body));
      return respond(200, { ok: true });
    }
    if (u.href === 'https://api.resend.com/emails') {
      backend.emails.push(JSON.parse(init.body));
      return respond(200, { id: `fake-${backend.emails.length}` });
    }
    backend.unexpected.push(`${method} ${u.href}`);
    throw new Error(`unexpected network call in test: ${method} ${u.origin}${u.pathname}`);
  };

  return backend;
}

// Installs fake env + fetch, loads a fresh copy of learn-api.js, and returns
// helpers. Call restore() in an after/afterEach hook.
//   registry  a learn/courses.json object to load the API with instead of the
//             real file (helpers/fixture-registry.mjs builds one with two courses);
//             by default the real file, or after the switch the registry as it
//             was before it (helpers/pre-switch.mjs)
export function setup({ env = {}, registry = LEGACY_RETIRED ? preSwitchRegistry() : undefined } = {}) {
  const savedEnv = {};
  const allKeys = new Set([...Object.keys(FAKE_ENV), ...CLEARED_ENV, ...Object.keys(env)]);
  for (const k of allKeys) savedEnv[k] = process.env[k];
  for (const k of CLEARED_ENV) delete process.env[k];
  Object.assign(process.env, FAKE_ENV);
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }

  const backend = createBackend();
  const savedFetch = globalThis.fetch;
  globalThis.fetch = backend.fetch;
  const savedWarn = console.warn;
  const savedError = console.error;
  const logs = [];
  console.warn = (...a) => logs.push(['warn', a.map(String).join(' ')]);
  console.error = (...a) => logs.push(['error', a.map(String).join(' ')]);

  const cache = new Map();
  if (registry) cache.set(path.join(REPO, 'learn/courses.json'), { exports: registry });
  const api = loadCjs(API_FILE, cache);

  // headers: extra request headers (an Origin, another Content-Type); the
  // page's own requests are JSON, so that is the default.
  async function call(body, { ip = '203.0.113.7', method = 'POST', raw, headers = {} } = {}) {
    const res = await api.handler({
      httpMethod: method,
      headers: { 'x-nf-client-connection-ip': ip, 'content-type': 'application/json', ...headers },
      body: raw !== undefined ? raw : JSON.stringify(body),
    });
    let json = null;
    try {
      json = JSON.parse(res.body);
    } catch (_) {
      json = null; // non-JSON body; the assertion on status will say what happened
    }
    return { status: res.statusCode, json, headers: res.headers };
  }

  async function signup(overrides = {}) {
    const res = await call({
      action: 'signup',
      name: 'Test Learner',
      email: `learner-${crypto.randomUUID().slice(0, 8)}@example.com`,
      passcode: 'fake-passcode-123',
      mode: 'solo',
      website: '',
      ...overrides,
    });
    if (res.status !== 200) throw new Error(`signup helper failed: ${res.status} ${JSON.stringify(res.json)}`);
    return res.json;
  }

  function restore() {
    globalThis.fetch = savedFetch;
    console.warn = savedWarn;
    console.error = savedError;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  return { api, backend, call, signup, restore, logs };
}

export function progressRow(backend, learnerId, lesson) {
  return backend.tables.course_progress.find(
    (r) => r.learner_id === learnerId && r.lesson_key === lesson
  );
}

export function pingsMatching(backend, re) {
  return backend.telegram.filter((m) => re.test(m.text));
}
