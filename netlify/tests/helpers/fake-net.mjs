// A fake network for the offline mail tests: command.rate_take / rate_count over an
// in-memory table on a clock the test moves, Resend (send, received email, raw download),
// Telegram, and the feedback_pins insert. Nothing leaves this machine.
//
// The functions are CommonJS in .js files. A package.json with "type": "module" above
// the checkout (some machines have one) would make Node read them as ESM, so they are
// compiled as CommonJS by hand. load(name) gives a fresh copy, so a function that reads
// env at load time (feedback.js LIMITS) sees the env the test set.
import Module, { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const FUNCTIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../functions');
const plainJs = Module._extensions['.js'];
Module._extensions['.js'] = (module, filename) => {
  if (!filename.startsWith(FUNCTIONS)) return plainJs(module, filename);
  module._compile(readFileSync(filename, 'utf8'), filename);
};
const require = createRequire(import.meta.url);

export function load(name) {
  for (const key of Object.keys(require.cache)) if (key.startsWith(FUNCTIONS)) delete require.cache[key];
  return require(path.join(FUNCTIONS, `${name}.js`));
}

const BASE_ENV = {
  SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', RESEND_API_KEY: 'r',
  EMAIL_FROM: 'HAND Protocol <hand@handprotocol.org>', EMAIL_TO_OPS: 'ops@example.com',
  TELEGRAM_BOT_TOKEN: 't', FORUM_GROUP_ID: '-100', ALERTS_TOPIC_ID: '7', INSPECTOR_TOPIC_ID: '9',
};
const CLEAR_ENV = [
  'EMAIL_DAILY_CAP', 'EMAIL_ACCOUNT_DAILY_CAP', 'EMAIL_RECEIPT_DAILY_CAP', 'EMAIL_FORWARD_DAILY_CAP',
  'FEEDBACK_EMAIL_DAILY_CAP', 'FEEDBACK_IP_BURST', 'FEEDBACK_IP_DAILY', 'FEEDBACK_HOURLY_CAP',
  'RESEND_FULL_ACCESS_API_KEY', 'RESEND_WEBHOOK_SECRET', 'RESEND_FORWARD_ROUTES', 'RESEND_FORWARD_FROM', 'COMMAND_BASE_URL',
];

// net.down: { rate, count, resend, telegram, pins, received, raw } -> true makes that part fail (500),
// 'throw' makes its fetch throw; down.telegram = 'hang' never answers. net.preset(bucket, key, n) fills a counter.
export function fakeNet() {
  const saved = {};
  for (const k of [...Object.keys(BASE_ENV), ...CLEAR_ENV]) saved[k] = process.env[k];
  for (const k of CLEAR_ENV) delete process.env[k];
  Object.assign(process.env, BASE_ENV);
  const realFetch = globalThis.fetch;
  const realWarn = console.warn; const realError = console.error;
  const net = {
    clock: 1_800_000_000_000,
    hits: [], counts: [], sent: [], onceKeys: [], files: {}, telegram: [], pins: [], down: {},
    received: {}, raw: Buffer.from('From: a@example.com\r\nSubject: hi\r\n\r\nhello'),
    logs: [],
    alerts() { return this.telegram.filter((m) => m.message_thread_id === 7); },
    buckets(b) { return this.hits.filter((h) => h.bucket === b).length; },
    preset(bucket, key, n) { for (let i = 0; i < n; i += 1) this.hits.push({ bucket, key, at: this.clock }); },
    restore() {
      globalThis.fetch = realFetch; console.warn = realWarn; console.error = realError;
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    },
  };
  console.warn = (...a) => net.logs.push(a.map(String).join(' '));
  console.error = (...a) => net.logs.push(a.map(String).join(' '));
  const answer = (status, data) => Promise.resolve({
    ok: status < 300, status,
    json: async () => data, text: async () => JSON.stringify(data),
    arrayBuffer: async () => (Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data))),
  });
  const fail = (part) => {
    if (net.down[part] === 'throw') throw new Error(`${part} offline`);
    return net.down[part] ? answer(500, { message: `${part} down` }) : null;
  };
  const inWindow = (b) => net.hits.filter((h) => h.bucket === b.p_bucket && h.key === b.p_key && h.at > net.clock - b.p_window_seconds * 1000);
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body && typeof init.body === 'string' ? JSON.parse(init.body) : {};
    if (u.endsWith('/rpc/rate_take')) {
      const f = (net.down.rateFor && net.down.rateFor(body.p_bucket)) ? answer(503, 'down') : fail('rate');
      if (f) return f;
      if (inWindow(body).length >= body.p_limit) return answer(200, false);
      net.hits.push({ bucket: body.p_bucket, key: body.p_key, at: net.clock });
      return answer(200, true);
    }
    if (u.endsWith('/rpc/rate_count')) {
      net.counts.push(body.p_bucket);
      const f = fail('count'); if (f) return f;
      return answer(200, inWindow(body).length);
    }
    if (u.endsWith('/rest/v1/feedback_pins')) {
      const f = fail('pins'); if (f) return f;
      net.pins.push(body);
      return answer(201, [{ id: `pin-${net.pins.length}` }]);
    }
    if (u.startsWith('https://api.telegram.org/')) {
      if (net.down.telegram === 'hang') return new Promise(() => {});
      const f = fail('telegram'); if (f) return f;
      net.telegram.push(body);
      return answer(200, { ok: true });
    }
    if (u === 'https://api.resend.com/emails') {
      const f = fail('resend'); if (f) return f;
      net.sent.push(body); net.onceKeys.push(init.headers?.['Idempotency-Key'] ?? null);
      return answer(200, { id: `em-${net.sent.length}` });
    }
    const got = u.match(/^https:\/\/api\.resend\.com\/emails\/receiving\/([^/]+)$/);
    if (got) {
      const f = fail('received'); if (f) return f;
      const email = net.received[decodeURIComponent(got[1])];
      return email ? answer(200, email) : answer(404, { message: 'not found' });
    }
    const files = u.match(/^https:\/\/api\.resend\.com\/emails\/receiving\/([^/]+)\/attachments$/);
    if (files) return answer(200, { data: net.files[decodeURIComponent(files[1])] ?? [] });
    if (u === 'https://raw.test/eml') {
      const f = fail('raw'); if (f) return f;
      return answer(200, net.raw);
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  return net;
}
