// HTTP journeys against the real local stack: learn-api and learn-mcp talking
// to a real PostgREST and Postgres. Needs `learn/dev/stack.sh up`.
//   LEARN_E2E_DIR=... node --test learn/dev/e2e/api.e2e.mjs
// Not part of `node --test learn/tests/*.test.mjs` (it is not under learn/tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, mcp, sql, sqlJson, stack, signup, freshIp, email, lessonsJson, ENV, ROOT } from './lib.mjs';

const L = lessonsJson();
const answersFor = (course, mod, door) => Object.fromEntries(
  L.courses[course].modules.find((m) => m.key === mod).checkpoint.quiz
    .filter((q) => !q.door || q.door === door).map((q) => [q.id, q.correct]));

const HOSTILE = '<img src=x onerror=alert(1)>';
const LONG = 'L'.repeat(5000);

test('sign-up, duplicate, wrong passcode, every action in every course', async () => {
  const ip = freshIp();
  const s = await signup('basic', { door: undefined }, ip);
  const tok = s.token;
  assert.ok(tok);
  const dup = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'Dup', email: email('basic'), passcode: 'passcode-123' }, { ip });
  assert.equal(dup.status, 409);
  const dupCase = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'Dup', email: email('basic').toUpperCase(), passcode: 'passcode-123' }, { ip });
  assert.equal(dupCase.status, 409, 'same email in capitals is the same account');
  const wrong = await api({ action: 'login', v: 2, email: email('basic'), passcode: 'nope-nope' }, { ip });
  assert.equal(wrong.status, 401);

  // claude-code: baseline, view, skip, known sections, complete, stuck, pin.
  let r = await api({ action: 'baseline', v: 2, course: 'claude-code', token: tok, answers: { used: 'yes', os: 'mac' }, known: ['start-here'], start: 'setup' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.enrollments['claude-code'].baseline.start, 'setup');
  r = await api({ action: 'view', v: 2, course: 'claude-code', lesson: 'setup', token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'prompting', status: 'skipped', token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'setup', checkpoint: { known: ['install'] }, token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'start-here', status: 'complete', checkpoint: { quiz: answersFor('claude-code', 'start-here'), tasks_done: 4 }, token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'stuck', v: 2, course: 'claude-code', lesson: 'setup', note: HOSTILE + LONG, token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'stuck', v: 2, course: 'claude-code', lesson: 'start-here', note: 'stuck after finishing', token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'pin', v: 2, course: 'claude-code', lesson: 'context', anchor: 'what-is-context', title: HOSTILE, note: HOSTILE + LONG, token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'unpin', v: 2, course: 'claude-code', lesson: 'context', anchor: 'what-is-context', token: tok });
  assert.equal(r.status, 200, r.text);

  const rows = sqlJson(`select p.lesson_key, p.status, p.checkpoint from command.course_progress p join command.course_learners l on l.id = p.learner_id where l.email = '${email('basic')}' and p.course_key = 'claude-code' order by p.lesson_key`);
  const by = Object.fromEntries(rows.map((x) => [x.lesson_key, x]));
  assert.equal(by['start-here'].status, 'complete', 'stuck on a complete module leaves it complete');
  assert.ok(by['start-here'].checkpoint.quiz, 'answers survive a stuck flag');
  assert.equal(by.setup.status, 'stuck');
  assert.deepEqual(by.setup.checkpoint.known, ['install'], 'known sections survive a stuck flag');
  assert.equal(by.setup.checkpoint.stuck_note.length, 2000, 'stuck note clipped to 2000');
  assert.equal(by.prompting.status, 'skipped');
  const pin = sqlJson(`select title, note, resolved_at from command.course_pins p join command.course_learners l on l.id = p.learner_id where l.email = '${email('basic')}'`)[0];
  assert.equal(pin.title, HOSTILE);
  assert.equal(pin.note.length, 1000);
  assert.ok(pin.resolved_at);

  // local-audit: doors and the scorecard.
  r = await api({ action: 'enroll', v: 2, course: 'local-audit', door: 'rep', token: tok });
  assert.equal(r.status, 200, r.text);
  r = await api({ action: 'enroll', v: 2, course: 'local-audit', door: 'owner', token: tok });
  assert.equal(r.json.enrollments['local-audit'].door, 'owner');
  r = await api({ action: 'enroll', v: 2, course: 'local-audit', door: 'nope', token: tok });
  assert.equal(r.status, 400);
  r = await api({ action: 'progress', v: 2, course: 'local-audit', lesson: 'run-the-audit', checkpoint: { scorecard: { a: { 'gbp-verified': 'y', 'rev-link': 'n' }, biz: HOSTILE, at: new Date().toISOString(), notes: LONG } }, token: tok });
  assert.equal(r.status, 200, r.text);
  // claude-code-101 (the live legacy course).
  r = await api({ action: 'progress', v: 2, course: 'claude-code-101', lesson: '00-welcome', status: 'complete', checkpoint: { quiz: {}, tasks_done: 4 }, token: tok });
  assert.equal(r.status, 200, r.text);
  const ens = sql(`select string_agg(e.course_key || ':' || coalesce(e.door,'-'), ',' order by e.course_key) from command.course_enrollments e join command.course_learners l on l.id = e.learner_id where l.email = '${email('basic')}'`);
  assert.equal(ens, 'claude-code:-,claude-code-101:-,local-audit:owner');
});

test('graduation: final module of claude-code once, with enrollment graduated_at', async () => {
  const s = await signup('grad');
  for (const m of L.courses['claude-code'].modules) {
    const r = await api({ action: 'progress', v: 2, course: 'claude-code', lesson: m.key, status: 'complete', checkpoint: { quiz: answersFor('claude-code', m.key) }, token: s.token });
    assert.equal(r.status, 200, r.text);
  }
  const again = await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'loop-engineering', status: 'complete', token: s.token });
  assert.equal(again.status, 200);
  assert.ok(again.json.enrollments['claude-code'].graduated_at);
  assert.equal(sql(`select count(*) from command.course_events e join command.course_learners l on l.id = e.learner_id where l.email='${email('grad')}' and kind='graduated'`), '1');
  // Legacy course graduation also stamps course_learners.graduated_at.
  const r = await api({ action: 'progress', v: 2, course: 'claude-code-101', lesson: '08-level-up', status: 'complete', token: s.token });
  assert.equal(r.status, 200);
  assert.notEqual(sql(`select graduated_at from command.course_learners where email='${email('grad')}'`), '');
});

test('rate limits: 9th sign-in for one email in 15 minutes is refused; coach brute force limited', async () => {
  await signup('limits');
  let last;
  for (let i = 1; i <= 9; i++) {
    last = await api({ action: 'login', v: 2, email: email('limits'), passcode: i === 9 ? 'passcode-123' : 'wrong-one' }, { ip: freshIp() });
    if (i <= 8) assert.equal(last.status, 401, `try ${i}`);
  }
  assert.equal(last.status, 429, 'the 9th try is refused even with the right passcode');
  assert.ok(last.headers.get('retry-after'));
  // Coach: 30 per 10 minutes per IP, fail closed.
  const ip = freshIp();
  for (let i = 1; i <= 30; i++) {
    const r = await api({ action: 'coach', password: 'guess-' + i }, { ip });
    assert.equal(r.status, 401, `coach try ${i}`);
  }
  const r31 = await api({ action: 'coach', password: ENV.COACH_PASSWORD }, { ip });
  assert.equal(r31.status, 429, 'the 31st coach try is refused, right password or not');
  const ok = await api({ action: 'coach', v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD }, { ip: freshIp() });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.learners.length >= 1);
});

test('old tabs: golden legacy request bodies (no course, no v) against the real stack', async () => {
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'learn/tests/fixtures/golden-requests.json'), 'utf8'));
  const mail = email('golden');
  let token = null;
  for (const req of g.requests) {
    const body = JSON.parse(JSON.stringify(req.body)
      .replaceAll('<EMAIL>', mail).replaceAll('<PASSCODE>', 'golden-pass-1').replaceAll('<COACH_PASSWORD>', ENV.COACH_PASSWORD)
      .replaceAll('<TOKEN>', token || ''));
    const r = await api(body, { ip: freshIp() });
    assert.equal(r.status, 200, `${req.name}: ${r.status} ${r.text.slice(0, 200)}`);
    if (r.json.token) token = r.json.token;
    if (req.body.action !== 'coach' && req.body.action !== 'view') {
      assert.equal(r.json.enrollments, undefined, `${req.name}: old shape has no enrollments`);
      for (const p of r.json.progress || []) assert.equal(p.course_key, undefined, `${req.name}: old shape rows have no course_key`);
    }
  }
  const rows = sqlJson(`select p.course_key, p.lesson_key, p.status from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' order by p.lesson_key`);
  assert.ok(rows.every((x) => x.course_key === 'claude-code-101'));
  assert.equal(rows.find((x) => x.lesson_key === '05-plan-your-app').status, 'stuck');
  assert.notEqual(sql(`select graduated_at from command.course_learners where email='${mail}'`), '');
});

test('agent link and the MCP endpoint over real HTTP', async () => {
  const a = await signup('agent-a');
  const b = await signup('agent-b');
  await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'setup', status: 'in_progress', token: b.token });
  const bBefore = sql(`select string_agg(p.lesson_key||p.status, ',' order by p.lesson_key) from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${email('agent-b')}'`);
  const link = await api({ action: 'agent_link', v: 2, course: 'claude-code', label: HOSTILE, token: a.token });
  assert.equal(link.status, 200, link.text);
  const T = link.json.token;
  assert.match(T, /^hl_[A-Za-z0-9_-]{43}$/);
  assert.equal(sql(`select count(*) from command.course_agent_tokens where token_hash = encode(sha256('${T}'::bytea), 'hex')`), '1');
  assert.equal(sql(`select count(*) from command.course_agent_tokens where token_hash = '${T}'`), '0', 'raw token never stored');

  // Legacy era.
  let r = await mcp(T, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.result.protocolVersion, '2025-06-18');
  r = await mcp(T, { jsonrpc: '2.0', method: 'notifications/initialized' }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } });
  assert.equal(r.status, 202);
  r = await mcp(T, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } });
  assert.equal(r.json.result.tools.length, 6);
  // Current era.
  const modern = { 'MCP-Protocol-Version': '2026-07-28' };
  r = await mcp(T, { jsonrpc: '2.0', id: 3, method: 'server/discover', params: {} }, { headers: modern });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.result.supportedVersions, ['2026-07-28']);
  r = await mcp(T, { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }, { headers: { ...modern, 'Mcp-Method': 'tools/list' } });
  assert.equal(r.json.result.tools.length, 6);

  const call = async (name, args, id) => {
    const res = await mcp(T, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, { headers: { ...modern, 'Mcp-Method': 'tools/call', 'Mcp-Name': name } });
    assert.equal(res.status, 200, res.text);
    return res.json.result;
  };
  let t = await call('learn_status', {}, 10);
  assert.equal(t.isError, false, t.content[0].text);
  assert.equal(t.structuredContent.learner.first_name, 'E2E');
  assert.equal(t.structuredContent.next.module, 'start-here');
  t = await call('learn_lesson', { course: 'claude-code', module: 'setup' }, 11);
  assert.equal(t.isError, false, t.content[0].text);
  t = await call('learn_check_off', { course: 'claude-code', achievement: 'installed-claude-code', note: `Ran claude --version ${HOSTILE}` }, 12);
  assert.equal(t.isError, false, t.content[0].text);
  t = await call('learn_check_off', { course: 'claude-code', achievement: 'installed-claude-code', note: 'Second time, harmless.' }, 13);
  assert.equal(t.structuredContent.already, true);
  t = await call('learn_checkpoint', { course: 'claude-code', module: 'setup' }, 14);
  assert.equal(t.isError, false);
  assert.ok(!JSON.stringify(t).includes('"correct"'), 'no right answers leak');
  t = await call('learn_checkpoint', { course: 'claude-code', module: 'setup', answers: { q1: 'b', q2: 'c', q3: 'b' }, tasks_done: true }, 15);
  assert.equal(t.structuredContent.passed, false);
  t = await call('learn_checkpoint', { course: 'claude-code', module: 'setup', answers: answersFor('claude-code', 'setup'), tasks_done: true }, 16);
  assert.equal(t.structuredContent.completed, true, t.content[0].text);
  t = await call('learn_stuck', { course: 'claude-code', module: 'prompting', note: `Agent says the learner is stuck ${HOSTILE}` }, 17);
  assert.equal(t.isError, false, t.content[0].text);
  t = await call('learn_submit_audit', {}, 18);
  assert.equal(t.isError, false);
  const all = Object.fromEntries(L.courses['local-audit'].scorecard.areas.flatMap((x) => x.items.map((i) => [i.id, 'y'])));
  t = await call('learn_submit_audit', { answers: all, business: HOSTILE, date: '2026-12-05' }, 19);
  assert.equal(t.structuredContent.complete, true, t.content[0].text);
  assert.equal(t.structuredContent.total, 100);
  t = await call('learn_status', { course: 'local-audit' }, 20);
  assert.equal(t.isError, false, t.content[0].text);
  t = await call('learn_status', { course: 'nope' }, 21);
  assert.equal(t.isError, true);

  const rowA = sqlJson(`select p.status, p.checkpoint->>'via' as via from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${email('agent-a')}' and p.lesson_key='setup'`)[0];
  assert.deepEqual(rowA, { status: 'complete', via: 'agent' });
  assert.equal(sql(`select source from command.course_achievements c join command.course_learners l on l.id=c.learner_id where l.email='${email('agent-a')}'`), 'agent');
  const bAfter = sql(`select string_agg(p.lesson_key||p.status, ',' order by p.lesson_key) from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${email('agent-b')}'`);
  assert.equal(bAfter, bBefore, "A's token never touched B's rows");
  assert.equal(sql(`select count(*) from command.course_achievements c join command.course_learners l on l.id=c.learner_id where l.email='${email('agent-b')}'`), '0');

  // Coach view sees the agent's report.
  const coach = await api({ action: 'coach', v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD }, { ip: freshIp() });
  assert.ok(coach.json.achievements.some((x) => x.source === 'agent' && x.learner_id === a.learner.id));

  // Bad requests.
  assert.equal((await mcp(null, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  const noTok = await mcp(null, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.match(noTok.headers.get('www-authenticate') || '', /^Bearer/);
  assert.equal((await mcp('hl_short', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  assert.equal((await mcp(`hl_${'A'.repeat(43)}`, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  assert.equal((await mcp(T, null, { method: 'GET' })).status, 405);
  assert.equal((await mcp(T, null, { method: 'DELETE' })).status, 405);
  const batch = await mcp(T, [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]);
  assert.equal(batch.status, 400);
  assert.equal(batch.json.error.code, -32600);
  const big = await mcp(T, null, { raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', pad: 'x'.repeat(1024 * 1024) }) });
  assert.equal(big.status, 413);
  const evil = await mcp(T, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { headers: { Origin: 'https://evil.example.com' } });
  assert.equal(evil.status, 403);

  // Five live tokens is the cap; revoke makes the next call 401.
  const ids = [link.json.created.id];
  for (let i = 0; i < 4; i++) {
    const more = await api({ action: 'agent_link', v: 2, course: 'claude-code', token: a.token });
    assert.equal(more.status, 200, more.text);
    ids.push(more.json.created.id);
  }
  const sixth = await api({ action: 'agent_link', v: 2, course: 'claude-code', token: a.token });
  assert.equal(sixth.status, 409);
  const list = await api({ action: 'agent_tokens', v: 2, course: 'claude-code', token: a.token });
  assert.equal(list.json.tokens.length, 5);
  // B cannot revoke A's token.
  const steal = await api({ action: 'agent_revoke', v: 2, course: 'claude-code', id: ids[0], token: b.token });
  assert.equal(steal.status, 404);
  const rev = await api({ action: 'agent_revoke', v: 2, course: 'claude-code', id: ids[0], token: a.token });
  assert.equal(rev.status, 200);
  const after = await mcp(T, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(after.status, 401);
  assert.match(after.headers.get('www-authenticate') || '', /^Bearer realm="hand-learn"/);
});

test('PostgREST down: limits fail the way the code says', async () => {
  const s = await signup('down');
  const link = await api({ action: 'agent_link', v: 2, course: 'claude-code', token: s.token });
  stack('rest-stop');
  try {
    const login = await api({ action: 'login', v: 2, email: email('down'), passcode: 'passcode-123' }, { ip: freshIp() });
    assert.equal(login.status, 500, 'login limiter fails open, then the lookup fails: a plain 500');
    const coach = await api({ action: 'coach', v: 2, password: ENV.COACH_PASSWORD }, { ip: freshIp() });
    assert.equal(coach.status, 503, 'coach limiter fails closed');
    const signupDown = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'X', email: email('down2'), passcode: 'passcode-123' }, { ip: freshIp() });
    assert.equal(signupDown.status, 500);
    const m = await mcp(link.json.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(m.status, 503, 'mcp limiter fails closed');
    const prog = await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'setup', status: 'in_progress', token: s.token });
    assert.equal(prog.status, 500);
    assert.equal(prog.json.error, 'Something went wrong on our side. Try again in a minute.');
  } finally {
    stack('rest-start');
  }
  const back = await api({ action: 'me', v: 2, token: s.token });
  assert.equal(back.status, 200);
});

test('two sign-ups for one email at once: one account and a 409', async () => {
  const body = { action: 'signup', v: 2, course: 'claude-code', name: 'Race', email: email('race'), passcode: 'passcode-123' };
  const rs = await Promise.all([1, 2, 3].map(() => api(body, { ip: freshIp() })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(sql(`select count(*) from command.course_learners where email='${email('race')}'`), '1');
});

test('coach view past the 1000-row cap (PGRST_DB_MAX_ROWS=1000, as on Supabase)', async () => {
  const tag = `bulk-${Date.now().toString(36)}`;
  sql(`insert into command.course_learners (name, email, passcode_hash, mode) select 'Bulk '||g, '${tag}-'||g||'@example.com', 's2$x$y', 'solo' from generate_series(1,150) g`);
  try {
    sql(`insert into command.course_progress (learner_id, course_key, lesson_key, status) select l.id, 'claude-code', m, 'complete' from command.course_learners l, unnest(array['start-here','setup','prompting','context','connectors','skills','build-the-app','subagents','loop-engineering']) m where l.email like '${tag}-%'`);
    const r = await api({ action: 'coach', v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD }, { ip: freshIp() });
    assert.equal(r.status, 200);
    const mine = r.json.progress.filter((p) => r.json.learners.some((l) => l.id === p.learner_id && l.email.startsWith(tag)));
    assert.equal(mine.length, 1350);
  } finally {
    sql(`delete from command.course_learners where email like '${tag}-%'`);
  }
});
