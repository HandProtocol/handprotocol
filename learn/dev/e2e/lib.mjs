// Shared helpers for the end-to-end journeys (they need learn/dev/stack.sh up).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../../..');
export const STATE = process.env.LEARN_E2E_DIR || `/tmp/learn-e2e-${process.getuid()}`;

export function stackEnv() {
  const out = {};
  const file = path.join(STATE, 'stack.env');
  if (!fs.existsSync(file)) throw new Error(`no ${file}: run learn/dev/stack.sh up first`);
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export const ENV = stackEnv();
export const BASE = `http://127.0.0.1:${ENV.WEB_PORT}`;
export const API = `${BASE}/.netlify/functions/learn-api`;
export const MCP = `${BASE}/.netlify/functions/learn-mcp`;

let ipSeq = 0;
// A fresh client address, so per-IP limits do not leak between journeys.
export const freshIp = () => `10.${(process.pid >> 8) & 255}.${process.pid & 255}.${++ipSeq % 250}`;
export const runId = Date.now().toString(36);
export const email = (tag) => `e2e-${runId}-${tag}@example.com`;

export async function api(body, { ip = '10.0.0.1' } = {}) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-e2e-client-ip': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

export async function mcp(token, msg, { headers = {}, method = 'POST', ip = '10.0.0.2', raw } = {}) {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'x-e2e-client-ip': ip, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(MCP, { method, headers: h, body: method === 'GET' || method === 'HEAD' ? undefined : (raw !== undefined ? raw : JSON.stringify(msg)) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

// Two stacks on one machine: stack.sh names its containers from LEARN_E2E_DIR
// and writes the names to stack.env, so a run never touches another's.
// LEARN_E2E_PG / LEARN_E2E_STACK still override.
export const PG_CONTAINER = process.env.LEARN_E2E_PG || ENV.PG_CONTAINER || 'learn-e2e-pg';
const STACK_SCRIPT = process.env.LEARN_E2E_STACK || path.join(ROOT, 'learn/dev/stack.sh');

export function sql(query) {
  return execFileSync('podman', ['exec', '-i', PG_CONTAINER, 'psql', '-U', 'postgres', '-h', 'localhost', '-d', 'postgres', '-At', '-F', '\t', '-c', query], { encoding: 'utf8' }).trim();
}

export function sqlJson(query) {
  const out = sql(`select coalesce(json_agg(t), '[]'::json) from (${query}) t`);
  return JSON.parse(out || '[]');
}

export function stack(cmd) {
  return execFileSync(STACK_SCRIPT, [cmd], { encoding: 'utf8', env: { ...process.env, LEARN_E2E_DIR: STATE } });
}

export async function signup(tag, extra = {}, ip = freshIp()) {
  const r = await api({ action: 'signup', v: 2, course: 'claude-code', name: `E2E ${tag}`, email: email(tag), passcode: 'passcode-123', ...extra }, { ip });
  if (r.status !== 200) throw new Error(`signup ${tag}: ${r.status} ${r.text}`);
  return r.json;
}

export function lessonsJson() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'netlify/functions/_learn-lessons.json'), 'utf8'));
}
