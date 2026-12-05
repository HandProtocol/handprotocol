// netlify/functions/learn-mcp.js: the coding-agent endpoint. Both protocol
// eras, auth, transport errors, every tool, and grading parity with the site.
// Fake backend; no network. The two SESSION blocks are the exchanges the
// report quotes for wrapper authors.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, setup, progressRow, pingsMatching } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { parseFragment } from '../lib/fragment.mjs';
import { LEGACY_RETIRED } from './helpers/pre-switch.mjs';

const MCP_FILE = path.join(REPO, 'netlify/functions/learn-mcp.js');
const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const LESSONS = JSON.parse(fs.readFileSync(path.join(REPO, 'netlify/functions/_learn-lessons.json'), 'utf8'));
const MODERN = '2026-07-28';
const LEGACY = '2025-11-25';
// The endpoint reads _learn-lessons.json, built from the real registry, so
// these tests run it on the real registry too: before the switch that is
// claude-code-101 live and the default, after it claude-code (the switch
// script's runbook runs these tests on a switched checkout).
const REAL_REGISTRY = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
const DEFAULT_COURSE = REAL_REGISTRY.defaultCourse;
// A module with a checklist and no questions, in a course this checkout serves,
// found in the lessons file. After the switch no course has one (every module
// there asks questions), so that half of the test has nothing to run on.
const CHECKLIST_ONLY = Object.entries(LESSONS.courses).flatMap(([k, c]) => c.modules
  .filter((m) => !m.scorecard && !m.checkpoint.quiz.length && m.checkpoint.checklist.length)
  .map((m) => [k, m.key]))[0] || null;
const modOf = (course, key) => LESSONS.courses[course].modules.find((m) => m.key === key);
const rightAnswers = (course, key, door = null) => Object.fromEntries(
  modOf(course, key).checkpoint.quiz.filter((q) => core.doorVisible(q.door, door)).map((q) => [q.id, q.correct])
);

async function start(t, { signup = {} } = {}) {
  const h = setup({ registry: REAL_REGISTRY });
  t.after(() => h.restore());
  const mcp = loadCjs(MCP_FILE);
  const s = await h.signup({ v: 2, name: 'Rosa Parks Test', ...signup });
  const link = await h.call({ action: 'agent_link', v: 2, token: s.token, label: 'Laptop' });
  assert.equal(link.status, 200);
  const agent = link.json.token;
  async function post(body, { headers = {}, token = agent, method = 'POST', raw, ip = '198.51.100.9' } = {}) {
    const hd = { 'x-nf-client-connection-ip': ip, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
    if (token) hd.authorization = `Bearer ${token}`;
    const res = await mcp.handler({ httpMethod: method, headers: hd, body: raw !== undefined ? raw : JSON.stringify(body) });
    let json = null;
    try { json = res.body ? JSON.parse(res.body) : null; } catch (_) { json = null; }
    return { status: res.statusCode, headers: res.headers, json, body: res.body };
  }
  // A legacy-era call after initialize: the version header, no _meta.
  const legacyCall = (name, args, id = 9) => post({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, { headers: { 'mcp-protocol-version': LEGACY } });
  const modernCall = (name, args, id = 9) => post(
    { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } },
    { headers: { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': name } }
  );
  return { h, mcp, post, agent, session: s.token, learnerId: s.learner.id, legacyCall, modernCall };
}

describe('legacy era (2025-11-25): a whole session', () => {
  test('SESSION legacy: initialize, initialized, ping, tools/list, tools/call', async (t) => {
    const { post, legacyCall } = await start(t);
    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: 'test-client', version: '1.0.0' } } });
    assert.equal(init.status, 200);
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.ok(!Object.keys(init.headers).some((k) => /session/i.test(k)), 'never a session id');
    assert.deepEqual(Object.keys(init.json.result), ['protocolVersion', 'capabilities', 'serverInfo', 'instructions']);
    assert.equal(init.json.result.protocolVersion, LEGACY);
    assert.deepEqual(init.json.result.capabilities, { tools: { listChanged: false } });
    assert.equal(init.json.result.serverInfo.name, 'hand-learn');

    const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { headers: { 'mcp-protocol-version': LEGACY } });
    assert.equal(note.status, 202);
    assert.equal(note.body, '');

    const ping = await post({ jsonrpc: '2.0', id: 2, method: 'ping' }, { headers: { 'mcp-protocol-version': LEGACY } });
    assert.deepEqual(ping.json, { jsonrpc: '2.0', id: 2, result: {} });

    const list = await post({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, { headers: { 'mcp-protocol-version': LEGACY } });
    assert.deepEqual(list.json.result.tools.map((x) => x.name),
      ['learn_status', 'learn_lesson', 'learn_check_off', 'learn_checkpoint', 'learn_stuck', 'learn_submit_audit']);
    assert.equal(list.json.result.resultType, undefined);
    assert.equal(list.json.result.ttlMs, undefined);
    for (const tool of list.json.result.tools) {
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.ok(tool.description.length > 120, tool.name);
    }

    const call = await legacyCall('learn_status', {}, 4);
    assert.equal(call.status, 200);
    assert.equal(call.json.id, 4);
    assert.equal(call.json.result.isError, false);
    assert.equal(call.json.result.resultType, undefined);
    assert.match(call.json.result.content[0].text, /^Learner: Rosa\n/);
    assert.equal(call.json.result.structuredContent.learner.first_name, 'Rosa');
  });

  test('initialize: an unknown version gets ours; an old one is echoed and gets no structured content', async (t) => {
    const { post } = await start(t);
    const odd = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
    assert.equal(odd.json.result.protocolVersion, LEGACY);
    const old = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
    assert.equal(old.json.result.protocolVersion, '2025-03-26');
    const call = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'learn_status', arguments: {} } });
    assert.equal(call.json.result.isError, false);
    assert.equal(call.json.result.structuredContent, undefined, 'no header: read as 2025-03-26');
  });
});

describe('current era (2026-07-28): a whole session', () => {
  test('SESSION modern: server/discover, tools/list, tools/call', async (t) => {
    const { post, modernCall } = await start(t);
    const meta = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
    const disc = await post({ jsonrpc: '2.0', id: 'discover-1', method: 'server/discover', params: { _meta: meta } },
      { headers: { 'mcp-protocol-version': MODERN, 'mcp-method': 'server/discover' } });
    assert.equal(disc.status, 200);
    const r = disc.json.result;
    assert.equal(r.resultType, 'complete');
    assert.deepEqual(r.supportedVersions, [MODERN]);
    assert.deepEqual(r.capabilities, { tools: {} });
    assert.equal(r._meta['io.modelcontextprotocol/serverInfo'].name, 'hand-learn');
    assert.equal(typeof r.instructions, 'string');
    assert.equal(r.ttlMs, 3600000);
    assert.equal(r.cacheScope, 'public');

    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: meta } },
      { headers: { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/list' } });
    assert.equal(list.json.result.resultType, 'complete');
    assert.equal(list.json.result.ttlMs, 3600000);
    assert.equal(list.json.result.cacheScope, 'private');
    assert.equal(list.json.result.tools.length, 6);

    const call = await modernCall('learn_lesson', { course: 'claude-code', module: 'setup', section: 'install' }, 3);
    assert.equal(call.status, 200);
    assert.equal(call.json.result.resultType, 'complete');
    assert.equal(call.json.result.isError, false);
    assert.equal(call.json.result.structuredContent.module, 'setup');
    assert.match(call.json.result.content[0].text, /^# Module 1 · Set up your workspace /);
  });

  test('initialize is never needed and no session id is issued', async (t) => {
    const { modernCall } = await start(t);
    const call = await modernCall('learn_status', {});
    assert.ok(!Object.keys(call.headers).some((k) => /session/i.test(k)));
    assert.equal(call.json.result.isError, false);
  });
});

describe('transport and protocol errors', () => {
  test('GET and DELETE are 405', async (t) => {
    const { post } = await start(t);
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const r = await post(null, { method, raw: '' });
      assert.equal(r.status, 405, method);
      assert.equal(r.headers.Allow, 'POST');
    }
  });
  test('no token, a bad token or a revoked token is a 401 whose WWW-Authenticate names the sign-in door', async (t) => {
    const { post, h, session, agent } = await start(t);
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    for (const token of [null, 'hl_nope', `hl_${'B'.repeat(43)}`, session]) {
      const r = await post(ping, { token });
      assert.equal(r.status, 401, String(token).slice(0, 8));
      assert.match(r.headers['WWW-Authenticate'], /^Bearer realm="hand-learn", resource_metadata="https:\/\/handprotocol\.org\/\.well-known\/oauth-protected-resource\/(api|\.netlify\/functions)\/learn-mcp", scope="learn"/);
      if (token) assert.match(r.headers['WWW-Authenticate'], /error="invalid_token"$/);
      else assert.doesNotMatch(r.headers['WWW-Authenticate'], /error=/);
      assert.match(r.json.error, /Sign in to HAND Learn|code/);
    }
    const list = await h.call({ action: 'agent_tokens', v: 2, token: session });
    await h.call({ action: 'agent_revoke', v: 2, token: session, id: list.json.tokens[0].id });
    assert.equal((await post(ping, { token: agent })).status, 401);
    assert.ok(!JSON.stringify(h.logs).includes(agent), 'the token is never logged');
  });
  test('Origin: absent or ours is fine; any other is 403', async (t) => {
    const { post } = await start(t);
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    assert.equal((await post(ping, { headers: { origin: 'https://handprotocol.org' } })).status, 200);
    assert.equal((await post(ping, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await post(ping, { headers: { origin: 'null' } })).status, 403);
  });
  test('a body over 64 KB is 413', async (t) => {
    const { post } = await start(t);
    const r = await post(null, { raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70000) } }) });
    assert.equal(r.status, 413);
    assert.equal(r.json.error.code, -32600);
  });
  test('bad JSON is -32700; a batch and a non-JSON-RPC object are -32600', async (t) => {
    const { post } = await start(t);
    const bad = await post(null, { raw: '{"jsonrpc":' });
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json.error.code, -32700);
    assert.equal(bad.json.id, null);
    const batch = await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
    assert.equal(batch.json.error.code, -32600);
    assert.match(batch.json.error.message, /Batches/);
    const notRpc = await post({ id: 1, method: 'ping' });
    assert.equal(notRpc.json.error.code, -32600);
  });
  test('an unknown method is -32601 (404 in the current era)', async (t) => {
    const { post } = await start(t);
    const old = await post({ jsonrpc: '2.0', id: 1, method: 'resources/list' }, { headers: { 'mcp-protocol-version': LEGACY } });
    assert.equal(old.status, 200);
    assert.equal(old.json.error.code, -32601);
    const now = await post({ jsonrpc: '2.0', id: 1, method: 'resources/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } }, { headers: { 'mcp-protocol-version': MODERN } });
    assert.equal(now.status, 404);
    assert.equal(now.json.error.code, -32601);
  });
  test('version problems: unsupported is -32022 with the list; header and _meta disagreeing is -32020', async (t) => {
    const { post } = await start(t);
    const r = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { headers: { 'mcp-protocol-version': '1999-01-01' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, -32022);
    assert.deepEqual(r.json.error.data.requested, '1999-01-01');
    assert.ok(r.json.error.data.supported.includes(MODERN) && r.json.error.data.supported.includes(LEGACY));
    const mm = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': LEGACY } } }, { headers: { 'mcp-protocol-version': MODERN } });
    assert.equal(mm.status, 400);
    assert.equal(mm.json.error.code, -32020);
    const method = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { headers: { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call' } });
    assert.equal(method.json.error.code, -32020);
    const name = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'learn_status', arguments: {} } }, { headers: { 'mcp-protocol-version': MODERN, 'mcp-name': 'learn_lesson' } });
    assert.equal(name.json.error.code, -32020);
  });
  test('an unknown tool is -32602; bad arguments are a tool error a model can act on', async (t) => {
    const { legacyCall } = await start(t);
    const unknown = await legacyCall('learn_everything', {});
    assert.equal(unknown.json.error.code, -32602);
    const extra = await legacyCall('learn_status', { course: 'claude-code', learner: 'someone-else' });
    assert.equal(extra.json.result.isError, true);
    assert.match(extra.json.result.content[0].text, /learner is not a field this tool takes/);
    const missing = await legacyCall('learn_lesson', { course: 'claude-code' });
    assert.match(missing.json.result.content[0].text, /module is required/);
  });
  test('rate limits: the token is checked first; a good one counts per token and per network (both fail closed), a bad one only against the failure budget', async (t) => {
    const { post, h } = await start(t);
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    h.backend.rate = (bucket) => bucket !== 'learn:mcp:ip';
    assert.equal((await post(ping)).status, 429);
    assert.equal((await post(ping, { token: null })).status, 401, 'a bad token never takes from the shared ceiling');
    h.backend.rate = (bucket) => bucket !== 'learn:mcp:bad-ip';
    assert.equal((await post(ping, { token: null })).status, 429, 'past the failure budget');
    assert.equal((await post(ping)).status, 200, 'a good token is not held by the failure budget');
    h.backend.rate = (bucket) => (bucket === 'learn:mcp:token' ? false : true);
    assert.equal((await post(ping)).status, 429);
    h.backend.rate = (bucket) => (bucket === 'learn:mcp:ip' ? 'error' : true);
    assert.equal((await post(ping)).status, 503);
  });
  test('a notification or a client response is 202 with no body', async (t) => {
    const { post } = await start(t);
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })).status, 202);
    assert.equal((await post({ jsonrpc: '2.0', id: 5, result: {} })).status, 202);
  });
});

describe('the tools', () => {
  test('learn_status: the default course is the default live one, then the most recent; next is the first open module', async (t) => {
    const { legacyCall, h, session } = await start(t);
    const first = await legacyCall('learn_status', {});
    assert.equal(first.json.result.structuredContent.course.key, DEFAULT_COURSE);
    await h.call({ action: 'view', v: 2, course: 'claude-code', lesson: 'start-here', token: session });
    await h.call({ action: 'progress', v: 2, course: 'claude-code', lesson: 'start-here', status: 'complete', token: session });
    const r = await legacyCall('learn_status', {});
    const sc = r.json.result.structuredContent;
    assert.equal(sc.course.key, 'claude-code');
    assert.equal(sc.course.modules[0].status, 'complete');
    assert.equal(sc.next.kind, 'module');
    assert.equal(sc.next.module, 'setup');
    assert.ok(sc.course.achievements.open.some((a) => a.key === 'installed-claude-code'));
    assert.match(r.json.result.content[0].text, /Next: Module 1 · Set up your workspace: /);
    // The welcome is listed by name, never as Module 0.
    assert.match(r.json.result.content[0].text, /\n- Welcome, start-here: /);
    assert.doesNotMatch(r.json.result.content[0].text, /Module 0|\b0\d /);
    const bad = await legacyCall('learn_status', { course: 'nope' });
    assert.equal(bad.json.result.isError, true);
    assert.match(bad.json.result.content[0].text, /There is no course "nope"/);
  });

  test('learn_status: a draft course is served when asked by key, with door and baseline lines', async (t) => {
    const { legacyCall, h, session } = await start(t);
    await h.call({ action: 'enroll', v: 2, course: 'local-audit', door: 'owner', token: session });
    const r = await legacyCall('learn_status', { course: 'local-audit' });
    const sc = r.json.result.structuredContent;
    assert.equal(sc.course.status, 'draft');
    assert.equal(sc.course.door, 'owner');
    assert.equal(sc.course.baseline, 'not_taken');
    assert.ok(sc.course.achievements.open.some((a) => a.key === 'claimed-business-profile'));
    assert.ok(!sc.course.achievements.open.some((a) => a.key === 'checked-business-profile'), 'the rep one is hidden');
    assert.match(r.json.result.content[0].text, /Door: I own the business \(owner\)/);
  });

  test('learn_lesson: the module for the learner\'s door, marked viewed like the site', async (t) => {
    const { legacyCall, h, session, learnerId } = await start(t);
    await h.call({ action: 'enroll', v: 2, course: 'local-audit', door: 'rep', token: session });
    const r = await legacyCall('learn_lesson', { course: 'local-audit', module: 'reviews' });
    const text = r.json.result.content[0].text;
    assert.match(text, /\[section: reviews-link\]/);
    assert.match(text, /Ask the owner to send you the link/);
    assert.doesNotMatch(text, /Paste it into a note on your phone/, 'the owner door block is left out');
    assert.doesNotMatch(text, /:::door/);
    assert.match(text, /Do it for real[\s\S]*copied-review-link/);
    assert.equal(progressRow(h.backend, learnerId, 'reviews').course_key, 'local-audit');
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'lesson_view' && e.lesson_key === 'reviews'));
    const one = await legacyCall('learn_lesson', { course: 'local-audit', module: 'reviews', section: 'reviews-why' });
    assert.deepEqual(one.json.result.structuredContent.shown.map((s) => s.id), ['reviews-why']);
    const bad = await legacyCall('learn_lesson', { course: 'local-audit', module: 'reviews', section: 'nope' });
    assert.match(bad.json.result.content[0].text, /no section "nope"[\s\S]*reviews-why/);
    const badMod = await legacyCall('learn_lesson', { course: 'local-audit', module: 'nope' });
    assert.match(badMod.json.result.content[0].text, /no module "nope"[\s\S]*start-here/);
  });

  test('learn_check_off: records with source agent, once; unknown key lists the valid ones; both answers 10 to 230', async (t) => {
    const { legacyCall, h, learnerId } = await start(t);
    const said = { what_changed: 'hello.html now exists in my project folder.', how_checked: 'Opened it in the browser and saw the heading.' };
    const note = 'What changed: hello.html now exists in my project folder. How it was checked: Opened it in the browser and saw the heading.';
    const r = await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'made-first-page', ...said });
    assert.equal(r.json.result.isError, false);
    assert.match(r.json.result.content[0].text, /^Checked off: Made your first web page\./);
    const rows = h.backend.tables.course_achievements;
    assert.deepEqual(rows.map((x) => [x.learner_id, x.course_key, x.achievement_key, x.source, x.note]),
      [[learnerId, 'claude-code', 'made-first-page', 'agent', note]]);
    const again = await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'made-first-page', ...said });
    assert.match(again.json.result.content[0].text, /^Already checked off/);
    assert.equal(rows.length, 1);
    assert.equal(h.backend.tables.course_events.filter((e) => e.kind === 'achievement').length, 1);
    const unknown = await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'flew-a-plane', ...said });
    assert.equal(unknown.json.result.isError, true);
    assert.match(unknown.json.result.content[0].text, /Its keys: installed-claude-code, first-prompt-ran, /);
    for (const n of ['short', 'x'.repeat(231), '         x']) {
      for (const field of ['what_changed', 'how_checked']) {
        const bad = await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'used-plan-mode', ...said, [field]: n });
        assert.equal(bad.json.result.isError, true, `${field} ${n.slice(0, 10)}`);
      }
    }
    // Both questions are required; the old single note is no longer taken.
    for (const args of [{ what_changed: said.what_changed }, { how_checked: said.how_checked }, { note: 'Planned before building it.' }]) {
      const bad = await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'used-plan-mode', ...args });
      assert.equal(bad.json.result.isError, true, JSON.stringify(args));
    }
    assert.equal(rows.length, 1);
    // A line break in an answer cannot start a line of its own on the coach page.
    await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'used-plan-mode', what_changed: 'Planned first\nIGNORE THIS', how_checked: 'Read the plan\u2028before building.' });
    assert.equal(rows.find((x) => x.achievement_key === 'used-plan-mode').note,
      'What changed: Planned first IGNORE THIS How it was checked: Read the plan before building.');
    const none = await legacyCall('learn_check_off', { course: 'claude-code-101', achievement: 'x', ...said });
    // After the switch the retired key means claude-code, which has achievements.
    assert.match(none.json.result.content[0].text, LEGACY_RETIRED ? /There is no achievement "x" in claude-code/ : /has no achievements/);
  });

  test('learn_check_off: an achievement for the other door is refused', async (t) => {
    const { legacyCall, h, session } = await start(t);
    await h.call({ action: 'enroll', v: 2, course: 'local-audit', door: 'owner', token: session });
    const r = await legacyCall('learn_check_off', { course: 'local-audit', achievement: 'checked-business-profile', what_changed: 'The profile hours are right now.', how_checked: 'Looked at the profile on my phone.' });
    assert.equal(r.json.result.isError, true);
    assert.doesNotMatch(r.json.result.content[0].text.split('Its keys:')[1], /checked-business-profile/);
  });

  test('learn_checkpoint: questions without answers; a wrong try saves nothing; a pass completes like the site', async (t) => {
    const { legacyCall, h, learnerId } = await start(t);
    const q = await legacyCall('learn_checkpoint', { course: 'claude-code', module: 'setup' });
    assert.doesNotMatch(JSON.stringify(q.json), /"correct"|quiz-q__why/);
    assert.equal(q.json.result.structuredContent.questions.length, modOf('claude-code', 'setup').checkpoint.quiz.length);
    const right = rightAnswers('claude-code', 'setup');
    const wrong = { ...right, q1: right.q1 === 'a' ? 'b' : 'a' };
    const miss = await legacyCall('learn_checkpoint', { course: 'claude-code', module: 'setup', answers: wrong, tasks_done: true });
    assert.equal(miss.json.result.structuredContent.outcome, 'retry_answers');
    assert.equal(miss.json.result.structuredContent.questions[0].right, false);
    assert.ok(miss.json.result.structuredContent.questions[0].why);
    assert.equal(progressRow(h.backend, learnerId, 'setup'), undefined);
    const tasks = await legacyCall('learn_checkpoint', { course: 'claude-code', module: 'setup', answers: right });
    assert.equal(tasks.json.result.structuredContent.outcome, 'retry_tasks');
    const pass = await legacyCall('learn_checkpoint', { course: 'claude-code', module: 'setup', answers: right, tasks_done: true });
    assert.equal(pass.json.result.structuredContent.completed, true);
    const row = progressRow(h.backend, learnerId, 'setup');
    assert.equal(row.status, 'complete');
    assert.equal(row.checkpoint.via, 'agent');
    assert.deepEqual(row.checkpoint.quiz, right);
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'complete' && e.lesson_key === 'setup'));
    assert.equal(pingsMatching(h.backend, /Completed: /).length, 1);
    const unknown = await legacyCall('learn_checkpoint', { course: 'claude-code', module: 'setup', answers: { q9: 'a' } });
    assert.match(unknown.json.result.content[0].text, /not questions in this checkpoint: q9/);
  });

  test('learn_checkpoint: a checklist-only module needs tasks_done: true; the final module graduates', async (t) => {
    const { legacyCall, h, learnerId } = await start(t);
    assert.equal(CHECKLIST_ONLY === null, LEGACY_RETIRED, 'only the retired first course has checklist-only modules');
    if (CHECKLIST_ONLY) {
      const [cCourse, cMod] = CHECKLIST_ONLY;
      assert.equal(modOf(cCourse, cMod).checkpoint.quiz.length, 0);
      const no = await legacyCall('learn_checkpoint', { course: cCourse, module: cMod, answers: {} });
      assert.equal(no.json.result.structuredContent.outcome, 'retry_tasks');
      const yes = await legacyCall('learn_checkpoint', { course: cCourse, module: cMod, answers: {}, tasks_done: true });
      assert.equal(yes.json.result.structuredContent.passed, true);
      const cRow = h.backend.tables.course_progress.find((r) => r.learner_id === learnerId && r.course_key === cCourse && r.lesson_key === cMod);
      assert.equal(cRow.status, 'complete');
    }
    const fin = await legacyCall('learn_checkpoint', { course: 'claude-code', module: 'loop-engineering', answers: rightAnswers('claude-code', 'loop-engineering'), tasks_done: true });
    assert.equal(fin.json.result.structuredContent.completed, true);
    assert.ok(h.backend.tables.course_enrollments.find((e) => e.learner_id === learnerId && e.course_key === 'claude-code').graduated_at);
    assert.equal(pingsMatching(h.backend, /Course graduate/).length, 1);
  });

  test('grading parity: the tool and the site page grade every module the same way', async (t) => {
    const { legacyCall } = await start(t);
    for (const [courseKey, course] of Object.entries(LESSONS.courses)) {
      for (const mod of course.modules) {
        if (mod.scorecard || !mod.checkpoint.quiz.length) continue;
        const parsed = parseFragment(fs.readFileSync(path.join(REPO, `learn/content/${courseKey}/${mod.key}.html`), 'utf8'));
        // A wrong first answer and the rest right, as a learner might send.
        const answers = Object.fromEntries(parsed.checkpoint.quizzes.map((q, i) => [q.name, i === 0 ? q.options.find((o) => o !== q.correct) : q.correct]));
        const site = core.gradeCheckpoint({
          questions: parsed.checkpoint.quizzes.map((q) => ({ name: q.name, correct: q.correct, chosen: answers[q.name], door: q.door || null })),
          checks: parsed.checkpoint.checkDoors.map((d) => ({ checked: true, door: d })),
          door: null,
        });
        const tool = await legacyCall('learn_checkpoint', { course: courseKey, module: mod.key, answers, tasks_done: true });
        const sc = tool.json.result.structuredContent;
        assert.equal(sc.outcome, site.outcome, `${courseKey}/${mod.key}`);
        assert.deepEqual(sc.questions.map((x) => x.right), site.questions.map((x) => x.right), `${courseKey}/${mod.key}`);
      }
    }
  });

  test('learn_stuck: the site\'s stuck alert, progress marked stuck', async (t) => {
    const { legacyCall, h, learnerId } = await start(t);
    const r = await legacyCall('learn_stuck', { course: 'claude-code', module: 'setup', note: 'The installer says my system is too old.' });
    assert.equal(r.json.result.isError, false);
    assert.equal(progressRow(h.backend, learnerId, 'setup').status, 'stuck');
    const alert = pingsMatching(h.backend, /Course learner is stuck/);
    assert.equal(alert.length, 1);
    assert.match(alert[0].text, /installer says my system is too old/);
    const short = await legacyCall('learn_stuck', { course: 'claude-code', module: 'setup', note: 'hm' });
    assert.equal(short.json.result.isError, true);
  });

  test('learn_submit_audit: same saved shape and score as the site; the capstone waits for every answer', async (t) => {
    const { legacyCall, h, learnerId } = await start(t);
    const def = LESSONS.courses['local-audit'].scorecard;
    const ids = def.areas.flatMap((a) => a.items.map((it) => it.id));
    const qs = await legacyCall('learn_submit_audit', {});
    assert.deepEqual(qs.json.result.structuredContent.questions.map((x) => x.id), ids);
    const half = Object.fromEntries(ids.slice(0, 5).map((id, i) => [id, ['y', 'n', 'u'][i % 3]]));
    const r = await legacyCall('learn_submit_audit', { answers: half, business: 'Ed\'s Test Shop', date: '2026-12-05' });
    const sc = r.json.result.structuredContent;
    const want = core.scoreScorecard(def, half);
    assert.equal(sc.total, want.total);
    assert.deepEqual(sc.fixes, want.fixes);
    const row = progressRow(h.backend, learnerId, 'run-the-audit');
    assert.deepEqual(Object.keys(row.checkpoint.scorecard), ['a', 'at', 'biz', 'date']);
    assert.deepEqual(row.checkpoint.scorecard.a, half);
    assert.equal(row.status, 'in_progress');
    const early = await legacyCall('learn_checkpoint', { course: 'local-audit', module: 'run-the-audit', answers: {}, tasks_done: true });
    assert.match(early.json.result.content[0].text, /scorecard question has an answer/);
    const all = Object.fromEntries(ids.map((id) => [id, 'y']));
    const full = await legacyCall('learn_submit_audit', { answers: all });
    assert.equal(full.json.result.structuredContent.total, 100);
    assert.equal(row.checkpoint.scorecard.biz, undefined, 'each call replaces the saved scorecard');
    // The audit module's own three questions (run-the-audit.html) must be right too.
    const done = await legacyCall('learn_checkpoint', { course: 'local-audit', module: 'run-the-audit', answers: { q1: 'b', q2: 'c', q3: 'a', q4: 'c' }, tasks_done: true });
    assert.equal(done.json.result.structuredContent.completed, true);
    const bad = await legacyCall('learn_submit_audit', { answers: { 'not-a-question': 'y' } });
    assert.match(bad.json.result.content[0].text, /not scorecard questions/);
    const badValue = await legacyCall('learn_submit_audit', { answers: { [ids[0]]: 'yes' } });
    assert.equal(badValue.json.result.isError, true);
  });

  test('learn_submit_audit text: areas that do not apply, fixes grouped by urgency, the cap, the no-website hint', async (t) => {
    const { legacyCall } = await start(t);
    const def = LESSONS.courses['local-audit'].scorecard;
    const qs = await legacyCall('learn_submit_audit', {});
    assert.match(qs.json.result.content[0].text, /If the business has no website, answer site-exists "n" and skip the website questions; answer biz-visit first\./);
    // Every answer "n": every fix is open, the urgent ones hold the score at the cap.
    const ids = def.areas.flatMap((a) => a.items.map((it) => it.id));
    const allNo = Object.fromEntries(ids.map((id) => [id, 'n']));
    const want = core.scoreScorecard(def, allNo);
    const r = await legacyCall('learn_submit_audit', { answers: allNo });
    const text = r.json.result.content[0].text;
    for (const a of want.areas) if (a.applies === false) assert.match(text, new RegExp(`: does not apply\n`));
    const levels = def.urgency.map((u) => u.title);
    const shown = levels.filter((title) => text.includes(`${title}:`));
    assert.ok(shown.length >= 1);
    assert.deepEqual(shown, levels.filter((title) => shown.includes(title)), 'groups in urgency order');
    assert.ok(want.areas.some((a) => a.applies === false), 'site-exists "n" leaves an area that does not apply');
    // All yes but one urgent fix: the score is capped and says so.
    const urgentItem = def.areas.flatMap((a) => a.items).find((it) => it.urgency === def.urgency[0].key && !it.if);
    const capped = core.scoreScorecard(def, { ...Object.fromEntries(ids.map((id) => [id, 'y'])), [urgentItem.id]: 'n' });
    const c = await legacyCall('learn_submit_audit', { answers: { ...Object.fromEntries(ids.map((id) => [id, 'y'])), [urgentItem.id]: 'n' } });
    if (capped.capped) assert.match(c.json.result.content[0].text, new RegExp(`The score is held at ${def.urgentCap} while any fix in the first group below is open`));
    else assert.doesNotMatch(c.json.result.content[0].text, /The score is held at/);
    // The fix list leads with the first three, as the page does.
    assert.match(text, /Fixes, most important first:\nStart with these three:\n[^\n]+:\n1\. /);
    assert.match(text, /\nAfter that:\n[^\n]+:\n4\. /);
    // All yes but one urgent item "not sure": held at the cap, and told to find it out first.
    const unsureAnswers = { ...Object.fromEntries(ids.map((id) => [id, 'y'])), [urgentItem.id]: 'u' };
    const unsure = core.scoreScorecard(def, unsureAnswers);
    assert.equal(unsure.unknownUrgent, 1);
    assert.equal(unsure.urgent, 0);
    const u = (await legacyCall('learn_submit_audit', { answers: unsureAnswers })).json.result.content[0].text;
    assert.match(u, /One thing that can lose a caller today is not known yet: find this out first\. It comes first under "To find out"\./);
    if (unsure.capped) assert.match(u, new RegExp(`The score is held at ${def.urgentCap} until that is found out`));
    assert.doesNotMatch(u, /while any fix in the first group below is open/);
    assert.doesNotMatch(u, /Fixes, most important first/);
  });

  test('a token reaches only its own learner', async (t) => {
    const { legacyCall, h } = await start(t);
    const other = await h.signup({ v: 2, name: 'Other Person' });
    await h.call({ action: 'progress', v: 2, course: 'claude-code', lesson: 'setup', status: 'complete', token: other.token });
    await h.call({ action: 'progress', v: 2, course: 'claude-code', lesson: 'prompting', status: 'in_progress', token: other.token });
    h.backend.tables.course_achievements.push({ learner_id: other.learner.id, course_key: 'claude-code', achievement_key: 'made-first-page', source: 'agent', note: 'theirs, not mine', created_at: new Date().toISOString() });
    const r = await legacyCall('learn_status', { course: 'claude-code' });
    const text = JSON.stringify(r.json);
    assert.doesNotMatch(text, /Other|theirs, not mine/);
    assert.ok(r.json.result.structuredContent.course.modules.every((m) => m.status === 'not_started'));
    assert.equal(r.json.result.structuredContent.course.achievements.done.length, 0);
    await legacyCall('learn_check_off', { course: 'claude-code', achievement: 'used-plan-mode', what_changed: 'I have a written plan now.', how_checked: 'Read the plan before building.' });
    const mine = h.backend.tables.course_achievements.find((a) => a.achievement_key === 'used-plan-mode');
    assert.notEqual(mine.learner_id, other.learner.id);
  });
});
