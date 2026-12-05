// HTTP journeys against the real local stack: learn-api and learn-mcp talking
// to a real PostgREST and Postgres. Needs `learn/dev/stack.sh up`.
//   LEARN_E2E_DIR=... node --test learn/dev/e2e/api.e2e.mjs
// Not part of `node --test learn/tests/*.test.mjs` (it is not under learn/tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { api, mcp, sql, sqlJson, stack, signup, freshIp, email, lessonsJson, ENV, ROOT, BASE, forgeSession, forgeCoachToken, rest, resetLimits } from './lib.mjs';

// Counters from an earlier run within the hour would refuse this one.
resetLimits();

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
  const dup = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'Dup', email: email('basic'), passcode: 'river-otter-42' }, { ip });
  assert.equal(dup.status, 409);
  const dupCase = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'Dup', email: email('basic').toUpperCase(), passcode: 'river-otter-42' }, { ip });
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
  // Graduation needs the final quiz passed (fix round 3), so the answers go too.
  const r = await api({ action: 'progress', v: 2, course: 'claude-code-101', lesson: '08-level-up', status: 'complete', checkpoint: { quiz: answersFor('claude-code-101', '08-level-up') }, token: s.token });
  assert.equal(r.status, 200);
  assert.notEqual(sql(`select graduated_at from command.course_learners where email='${email('grad')}'`), '');
});

test('sign-in limits: 8 wrong per email per network, wrong ones only per email, 60 per network; coach 30 per network', async () => {
  resetLimits();
  await signup('limits');
  const net = freshIp();
  for (let i = 1; i <= 8; i++) {
    const r = await api({ action: 'login', v: 2, email: email('limits'), passcode: 'wrong-one' }, { ip: net });
    assert.equal(r.status, 401, `try ${i}`);
  }
  const ninth = await api({ action: 'login', v: 2, email: email('limits'), passcode: 'river-otter-42' }, { ip: net });
  assert.equal(ninth.status, 429, 'the 9th try from that network is refused even with the right passcode');
  assert.equal(ninth.headers.get('retry-after'), '900');
  // The stranger ran out on their own network; the learner on theirs gets in.
  const own = await api({ action: 'login', v: 2, email: email('limits'), passcode: 'river-otter-42' }, { ip: freshIp() });
  assert.equal(own.status, 200, own.text);
  // A stranger on five networks: 40 wrong in the hour. The right passcode
  // from the learner's own network still signs in, and takes nothing.
  resetLimits();
  for (let n = 0; n < 5; n++) {
    const ip = freshIp();
    for (let i = 0; i < 8; i++) {
      const r = await api({ action: 'login', v: 2, email: email('limits'), passcode: `wrong-${n}-${i}` }, { ip });
      assert.equal(r.status, 401);
    }
  }
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:login:wrong'"), '40');
  const mine = freshIp();
  for (let i = 0; i < 3; i++) {
    const r = await api({ action: 'login', v: 2, email: email('limits'), passcode: 'river-otter-42' }, { ip: mine });
    assert.equal(r.status, 200, 'the learner signs in while her email is under attack');
  }
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:login:wrong'"), '40', 'a right passcode is never counted');
  // Past 40 wrong in the hour, a new network gets 3 wrong tries, then waits.
  const sixth = freshIp();
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await api({ action: 'login', v: 2, email: email('limits'), passcode: `w6-${i}` }, { ip: sixth })).status);
  assert.deepEqual(codes, [401, 401, 401, 429, 429]);
  // Per network: 60 sign-ins in 10 minutes, whatever the email.
  const busy = freshIp();
  for (let i = 1; i <= 60; i++) {
    const r = await api({ action: 'login', v: 2, email: email(`nobody-${i}`), passcode: 'wrong-one' }, { ip: busy });
    assert.equal(r.status, 401, `network try ${i}`);
  }
  assert.equal((await api({ action: 'login', v: 2, email: email('nobody-61'), passcode: 'wrong-one' }, { ip: busy })).status, 429);
  // Coach: 30 per 10 minutes per network, fail closed.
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
  // Letters only in tool results (a name is the learner's own words): "E2E agent-a" reads "EE".
  assert.equal(t.structuredContent.learner.first_name, 'EE');
  assert.match(t.content[0].text, /^Learner: EE$/m);
  assert.equal(t.structuredContent.next.module, 'start-here');
  t = await call('learn_lesson', { course: 'claude-code', module: 'setup' }, 11);
  assert.equal(t.isError, false, t.content[0].text);
  t = await call('learn_check_off', { course: 'claude-code', achievement: 'installed-claude-code', what_changed: `Claude Code is installed ${HOSTILE}`, how_checked: 'Ran claude --version in a terminal.' }, 12);
  assert.equal(t.isError, false, t.content[0].text);
  t = await call('learn_check_off', { course: 'claude-code', achievement: 'installed-claude-code', what_changed: 'Second time, harmless.', how_checked: 'Ran claude --version again.' }, 13);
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
  assert.doesNotMatch(t.content[0].text, /Do not send it again/);
  t = await call('learn_stuck', { course: 'claude-code', module: 'prompting', note: 'Again' }, 170);
  assert.equal(t.isError, false, t.content[0].text);
  assert.match(t.content[0].text, /Do not send it again/, 'a second flag within the hour is saved, not sent');
  t = await call('learn_submit_audit', {}, 18);
  assert.equal(t.isError, false);
  const all = Object.fromEntries(L.courses['local-audit'].scorecard.areas.flatMap((x) => x.items.map((i) => [i.id, 'y'])));
  t = await call('learn_submit_audit', { answers: all, business: HOSTILE, date: '2026-12-05' }, 19);
  assert.equal(t.structuredContent.complete, true, t.content[0].text);
  assert.equal(t.structuredContent.total, 100);
  assert.match(t.content[0].text, /Score: 100 out of 100/);
  // The scorecard's new rules, as the agent reads them.
  const def = L.courses['local-audit'].scorecard;
  const allY = Object.fromEntries(def.areas.flatMap((x) => x.items.map((i) => [i.id, 'y'])));
  // A business with no website: the website areas do not apply, and the first fix is to get one.
  t = await call('learn_submit_audit', { answers: { ...allY, 'site-exists': 'n' }, business: 'No Site Bakery', date: '2026-12-05' }, 190);
  assert.equal(t.isError, false, t.content[0].text);
  assert.match(t.content[0].text, /^- How search reads the site: does not apply$/m);
  assert.match(t.content[0].text, /^- Works on a phone, quick and secure: does not apply$/m);
  const na = t.structuredContent.areas.filter((x) => x.applies === false).map((x) => x.key).sort();
  assert.deepEqual(na, ['page', 'speed']);
  assert.equal(t.structuredContent.fixes[0].id, 'site-exists', t.content[0].text);
  assert.equal(t.structuredContent.complete, true, 'the skipped website questions need no answer');
  // Not on Google Maps: the profile and review items wait on it; the one fix is to get listed.
  t = await call('learn_submit_audit', { answers: { ...allY, 'gbp-exists': 'n' }, business: 'Unlisted Garage', date: '2026-12-05' }, 191);
  assert.equal(t.structuredContent.fixes[0].id, 'gbp-exists', t.content[0].text);
  assert.ok(!t.structuredContent.fixes.some((f) => f.id === 'rev-count'), 'items waiting on the listing are not listed as fixes');
  assert.match(t.content[0].text, /Fix first: these can lose a caller today:\n1\. /);
  // The cap: everything yes but one fix of the first group: held at the cap.
  t = await call('learn_submit_audit', { answers: { ...allY, 'list-social': 'n' }, business: 'Almost There Cafe', date: '2026-12-05' }, 192);
  assert.equal(t.structuredContent.total, def.urgentCap, t.content[0].text);
  assert.match(t.content[0].text, new RegExp(`held at ${def.urgentCap} while any fix in the first group`));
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
    // Sign-in, sign-up and coach fail closed: no counter, no tries.
    const login = await api({ action: 'login', v: 2, email: email('down'), passcode: 'river-otter-42' }, { ip: freshIp() });
    assert.equal(login.status, 503, 'login limiter fails closed');
    assert.equal(login.json.error, 'Please try again in a minute.');
    const coach = await api({ action: 'coach', v: 2, password: ENV.COACH_PASSWORD }, { ip: freshIp() });
    assert.equal(coach.status, 503, 'coach limiter fails closed');
    const signupDown = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'X', email: email('down2'), passcode: 'river-otter-42' }, { ip: freshIp() });
    assert.equal(signupDown.status, 503, 'sign-up limiter fails closed');
    const m = await mcp(link.json.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(m.status, 503, 'mcp limiter fails closed');
    // A signed-in save: the session lookup itself needs the database: a plain 500 the page queues on.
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
  const body = { action: 'signup', v: 2, course: 'claude-code', name: 'Race', email: email('race'), passcode: 'river-otter-42' };
  const rs = await Promise.all([1, 2, 3].map(() => api(body, { ip: freshIp() })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(sql(`select count(*) from command.course_learners where email='${email('race')}'`), '1');
});

test('coach view: pages of 100 learners, past the 1000-row cap (PGRST_DB_MAX_ROWS=1000, as on Supabase)', async () => {
  const tag = `bulk-${Date.now().toString(36)}`;
  const mods = L.courses['claude-code'].modules.map((m) => m.key);
  sql(`insert into command.course_learners (name, email, passcode_hash, mode) select 'Bulk '||g, '${tag}-'||g||'@example.com', 's2$x$y', 'solo' from generate_series(1,150) g`);
  try {
    sql(`insert into command.course_enrollments (learner_id, course_key) select id, 'claude-code' from command.course_learners where email like '${tag}-%'`);
    sql(`insert into command.course_progress (learner_id, course_key, lesson_key, status, checkpoint) select l.id, 'claude-code', m, 'complete', '{"quiz":{"q1":"a"},"via":"site"}' from command.course_learners l, unnest(array[${mods.map((m) => `'${m}'`).join(',')}]) m where l.email like '${tag}-%'`);
    const total = Number(sql("select count(*) from command.course_enrollments where course_key='claude-code'"));
    let token = null;
    const learners = [];
    const progress = [];
    let page = 0;
    for (;;) {
      const r = await api({ action: 'coach', v: 2, course: 'claude-code', page, ...(token ? { coach_token: token } : { password: ENV.COACH_PASSWORD }) }, { ip: freshIp() });
      assert.equal(r.status, 200, r.text);
      assert.ok(r.json.enrollments.length <= 100);
      assert.equal(r.json.page, page);
      if (page > 0) assert.equal(r.json.events.length, 0, 'events on the first page only');
      token = r.json.coach_token;
      learners.push(...r.json.learners);
      progress.push(...r.json.progress);
      if (!r.json.more) break;
      page++;
    }
    assert.ok(page >= 1, 'more than one page');
    assert.equal(learners.length, total, 'every enrolled learner, once');
    assert.equal(new Set(learners.map((l) => l.id)).size, total);
    const mine = progress.filter((p) => learners.some((l) => l.id === p.learner_id && l.email.startsWith(tag)));
    assert.equal(mine.length, 150 * mods.length);
    assert.ok(mine.length > 1000);
    assert.ok(mine.every((p) => p.checkpoint && p.checkpoint.via === 'site' && p.checkpoint.quiz === undefined), 'quiz answers stay in the database');
  } finally {
    sql(`delete from command.course_learners where email like '${tag}-%'`);
  }
});

const meOf = (tok) => api({ action: 'me', v: 2, token: tok });
const learnerId = (tag) => sql(`select id from command.course_learners where email='${email(tag)}'`);

test('the 5-token cap is held by the database: 10 parallel requests, exactly 5 live, clean refusals', async () => {
  // Through the API: every request passes the app's own count at once; the trigger decides.
  const a = await signup('cap-api');
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => api({ action: 'agent_link', v: 2, course: 'claude-code', label: `par ${i}`, token: a.token })));
  const codes = rs.map((r) => r.status).sort();
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 409, 409, 409, 409, 409], rs.map((r) => r.text.slice(0, 120)).join(' | '));
  for (const r of rs.filter((x) => x.status === 409)) assert.equal(r.json.error, 'You have 5 agents connected. Disconnect one first.');
  assert.equal(sql(`select count(*) from command.course_agent_tokens where learner_id='${a.learner.id}' and revoked_at is null`), '5');
  // Straight at PostgREST with the service role (no app check at all).
  const b = await signup('cap-rest');
  const direct = await Promise.all(Array.from({ length: 10 }, (_, i) => rest('/course_agent_tokens', {
    method: 'POST', prefer: 'return=minimal',
    body: { learner_id: b.learner.id, token_hash: `${'0'.repeat(56)}${String(1000 + i)}${Date.now().toString(16).slice(-4)}`.slice(-64), label: `direct ${i}` },
  })));
  const ok = direct.filter((r) => r.status === 201).length;
  assert.equal(ok, 5, direct.map((r) => `${r.status} ${r.text.slice(0, 80)}`).join(' | '));
  for (const r of direct.filter((x) => x.status !== 201)) {
    assert.equal(r.status, 400, 'a refusal, not a 500');
    assert.equal(r.json.code, 'P0001');
    assert.match(r.json.message, /^course_agent_tokens_cap: at most 5 live tokens per learner$/);
  }
  assert.equal(sql(`select count(*) from command.course_agent_tokens where learner_id='${b.learner.id}' and revoked_at is null`), '5');
  // Revoke one through the API: a new one is allowed again, and the cap holds after it.
  const list = await api({ action: 'agent_tokens', v: 2, course: 'claude-code', token: b.token });
  assert.equal(list.json.tokens.length, 5);
  assert.equal((await api({ action: 'agent_link', v: 2, course: 'claude-code', token: b.token })).status, 409);
  assert.equal((await api({ action: 'agent_revoke', v: 2, course: 'claude-code', id: list.json.tokens[0].id, token: b.token })).status, 200);
  const again = await api({ action: 'agent_link', v: 2, course: 'claude-code', token: b.token });
  assert.equal(again.status, 200, again.text);
  assert.equal((await api({ action: 'agent_link', v: 2, course: 'claude-code', token: b.token })).status, 409);
  assert.equal(sql(`select count(*) from command.course_agent_tokens where learner_id='${b.learner.id}' and revoked_at is null`), '5');
});

test('explicit revokes: anon and authenticated are refused on every course table; service_role works', async () => {
  const tables = ['course_learners', 'course_progress', 'course_pins', 'course_events', 'course_enrollments', 'course_agent_tokens', 'course_achievements'];
  const s = await signup('revokes');
  for (const role of ['anon', 'authenticated']) {
    for (const t of tables) {
      const col = t === 'course_learners' ? 'id' : 'learner_id';
      const tries = [
        ['select', await rest(`/${t}?select=*&limit=1`, { role })],
        ['insert', await rest(`/${t}`, { role, method: 'POST', body: t === 'course_learners' ? { name: 'x' } : { learner_id: s.learner.id }, prefer: 'return=minimal' })],
        ['update', await rest(`/${t}?${col}=eq.${s.learner.id}`, { role, method: 'PATCH', body: { [col]: s.learner.id }, prefer: 'return=minimal' })],
        ['delete', await rest(`/${t}?${col}=eq.${s.learner.id}`, { role, method: 'DELETE' })],
      ];
      // The table privileges themselves, not only the schema: none for either role.
      const privs = sql(`select string_agg(p, ',') from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where has_table_privilege('${role}', 'command.${t}', p)`);
      assert.equal(privs, '', `${role} holds no privilege on ${t}`);
      for (const [op, r] of tries) {
        assert.ok(r.status === 401 || r.status === 403, `${role} ${op} ${t}: ${r.status} ${r.text.slice(0, 120)}`);
        assert.equal(r.json && r.json.code, '42501', `${role} ${op} ${t}: permission denied`);
      }
    }
  }
  for (const t of tables) assert.equal((await rest(`/${t}?select=*&limit=1`)).status, 200, `service_role select ${t}`);
  const ins = await rest('/course_events', { method: 'POST', prefer: 'return=representation', body: { learner_id: s.learner.id, course_key: 'claude-code', kind: 'e2e' } });
  assert.equal(ins.status, 201, ins.text);
  const upd = await rest(`/course_events?id=eq.${ins.json[0].id}`, { method: 'PATCH', prefer: 'return=minimal', body: { kind: 'e2e-2' } });
  assert.equal(upd.status, 204, upd.text);
  const del = await rest(`/course_events?id=eq.${ins.json[0].id}`, { method: 'DELETE' });
  assert.equal(del.status, 204, del.text);
  // No password hash ever reaches anon, even through a view or RPC it could find.
  assert.notEqual((await rest('/course_learners?select=passcode_hash', { role: null })).status, 200);
});

test('sessions: two devices, sign out everywhere, old token shapes, expiry', async () => {
  const s = await signup('sess');
  const dev1 = s.token;
  const dev2 = (await api({ action: 'login', v: 2, email: email('sess'), passcode: 'river-otter-42' }, { ip: freshIp() })).json.token;
  const old = forgeSession(`${s.learner.id}.${Math.floor(Date.now() / 1000) + 3600}`); // before session versions
  assert.equal((await meOf(dev1)).status, 200);
  const renewed = await meOf(dev2);
  assert.equal(renewed.status, 200);
  assert.ok(renewed.json.token, 'me hands back a fresh token');
  assert.equal((await meOf(old)).status, 200, 'a token from before session versions reads as version 0');
  // A plain sign-out ends nothing on the server (tokens are not kept there).
  assert.equal((await api({ action: 'signout', v: 2, token: dev1 })).status, 200);
  assert.equal((await meOf(dev1)).status, 200);
  // Sign out everywhere from device 2.
  const all = await api({ action: 'signout', v: 2, everywhere: true, token: dev2 });
  assert.equal(all.status, 200, all.text);
  assert.equal(sql(`select session_version from command.course_learners where id='${s.learner.id}'`), '1');
  for (const [name, tok] of [['device 1', dev1], ['device 2', dev2], ['renewed', renewed.json.token], ['old shape', old]]) {
    const r = await meOf(tok);
    assert.equal(r.status, 401, name);
    assert.equal(r.json.error, 'Please sign in again.', name);
  }
  // Writes with a dead token are a clean 401 too.
  assert.equal((await api({ action: 'progress', v: 2, course: 'claude-code', lesson: 'setup', status: 'in_progress', token: dev1 })).status, 401);
  const back = await api({ action: 'login', v: 2, email: email('sess'), passcode: 'river-otter-42' }, { ip: freshIp() });
  assert.equal(back.status, 200);
  assert.equal((await meOf(back.json.token)).status, 200, 'signing in again works');
  // A forged future version, an expired token, a junk version: 401, never 500.
  assert.equal((await meOf(forgeSession(`${s.learner.id}.${Math.floor(Date.now() / 1000) + 3600}.7`))).status, 401);
  assert.equal((await meOf(forgeSession(`${s.learner.id}.${Math.floor(Date.now() / 1000) - 5}.1`))).status, 401);
  assert.equal((await meOf(forgeSession(`${s.learner.id}.${Math.floor(Date.now() / 1000) + 3600}.x`))).status, 401);
  assert.equal((await meOf(forgeSession(`not-a-uuid.${Math.floor(Date.now() / 1000) + 3600}.0`))).status, 401);
});

test('learner limits: stuck alerts, pin cap, write budget', async () => {
  // Earlier journeys spend the site's 15-a-minute alert budget, and a new
  // account may not use the stuck reserve (fix round 3): start clean.
  resetLimits();
  const s = await signup('stuckcap');
  const stuck = (lesson, note) => api({ action: 'stuck', v: 2, course: 'claude-code', lesson, note, token: s.token });
  let r = await stuck('setup', 'first');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.alerted, true);
  r = await stuck('setup', 'second');
  assert.equal(r.json.alerted, false, 'one alert per module an hour');
  const mods = L.courses['claude-code'].modules.map((m) => m.key).filter((k) => k !== 'setup');
  const alerted = [];
  for (const m of mods.slice(0, 5)) alerted.push((await stuck(m, 'more')).json.alerted);
  assert.deepEqual(alerted, [true, true, true, true, false], 'five alerts per learner an hour');
  const held = sqlJson(`select detail->>'alert' as alert, detail->>'note' as note from command.course_events where learner_id='${s.learner.id}' and kind='stuck' order by created_at`);
  assert.equal(held.length, 7, 'every flag is saved as an event');
  assert.deepEqual(held.map((x) => x.alert), [null, 'held', null, null, null, null, 'held']);
  assert.equal(sql(`select count(*) from command.course_progress where learner_id='${s.learner.id}' and status='stuck'`), '6');
  // Old tab shape: no `alerted` key.
  const oldShape = await api({ action: 'stuck', lesson: '00-welcome', note: 'old tab', token: s.token });
  assert.equal(oldShape.status, 200, oldShape.text);
  assert.equal(oldShape.json.alerted, undefined);

  // Pins: 200 rows a learner.
  const p = await signup('pincap');
  const pin = (anchor) => api({ action: 'pin', v: 2, course: 'claude-code', lesson: 'context', anchor, title: anchor, token: p.token });
  for (let i = 1; i <= 200; i++) {
    const x = await pin(`sec-${i}`);
    assert.equal(x.status, 200, `pin ${i}: ${x.text.slice(0, 100)}`);
  }
  const full = await pin('sec-201');
  assert.equal(full.status, 409);
  assert.equal(full.json.error, 'You have 200 pinned sections. Unpin a few on the review page first.');
  assert.equal((await pin('sec-5')).status, 200, 'pinning one already pinned is fine at the cap');
  assert.equal((await api({ action: 'unpin', v: 2, course: 'claude-code', lesson: 'context', anchor: 'sec-7', token: p.token })).status, 200);
  const reuse = await pin('sec-201');
  assert.equal(reuse.status, 200, reuse.text.slice(0, 200));
  assert.equal(sql(`select count(*) from command.course_pins where learner_id='${p.learner.id}'`), '200');
  assert.equal(sql(`select count(*) from command.course_pins where learner_id='${p.learner.id}' and anchor='sec-7'`), '0', 'the unpinned row was taken over');
  // Ten at once at the cap: still at most 200 rows.
  await api({ action: 'unpin', v: 2, course: 'claude-code', lesson: 'context', anchor: 'sec-8', token: p.token });
  const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => pin(`burst-${i}`)));
  const pinRows = Number(sql(`select count(*) from command.course_pins where learner_id='${p.learner.id}'`));
  fs.writeFileSync(path.join(process.env.LEARN_E2E_DIR || '/tmp', 'pin-burst.txt'), `${burst.map((b) => b.status).join(',')} rows=${pinRows}\n`);
  assert.ok(pinRows <= 200, `pin rows after a burst at the cap: ${pinRows} (${burst.map((b) => b.status).join(',')})`);

  // Write budget: 400 writes an hour per learner (pins above used 214 of this learner's).
  const used = 200 + 1 + 1 + 1 + 1 + 1 + 10;
  let n = used;
  let last;
  while (n < 400) {
    const batch = await Promise.all(Array.from({ length: Math.min(25, 400 - n) }, () => api({ action: 'view', v: 2, course: 'claude-code', lesson: 'setup', token: p.token })));
    for (const b of batch) assert.equal(b.status, 200, `write ${++n}: ${b.text.slice(0, 80)}`);
  }
  last = await api({ action: 'view', v: 2, course: 'claude-code', lesson: 'setup', token: p.token });
  assert.equal(last.status, 429, 'the 401st write in an hour');
  assert.equal(last.headers.get('retry-after'), '3600');
  assert.equal((await meOf(p.token)).status, 200, 'reading is never limited');
});

test('Learn email budget: with the senders unset, no count is kept (the code skips before the budget)', async () => {
  for (let i = 0; i < 3; i++) await signup(`mail-${i}`);
  assert.equal(sql("select count(*) from command.rate_hits where bucket in ('email:learn','email:day')"), '0');
});

// A raw request, so Host can be set (fetch will not).
function rawPost(pathName, { headers = {}, body = '' } = {}) {
  const u = new URL(BASE);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, path: pathName, method: 'POST', headers: { 'x-e2e-client-ip': freshIp(), 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      let t = '';
      res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (_) { /* */ } resolve({ status: res.statusCode, json: j, text: t }); });
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('JSON only and Origin checks over real HTTP (cross-site form, curl, our pages, a deploy preview, localhost)', async () => {
  const P = '/.netlify/functions/learn-api';
  const host = new URL(BASE).host;
  const body = (tag) => JSON.stringify({ action: 'signup', v: 2, course: 'claude-code', name: 'Origin', email: email(tag), passcode: 'river-otter-42' });
  const count = (tag) => sql(`select count(*) from command.course_learners where email='${email(tag)}'`);
  // A hostile page's plain form post (urlencoded) and its text/plain trick (a JSON body without a preflight).
  let r = await rawPost(P, { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example.com', Host: host }, body: `action=signup&email=${email('o-form')}` });
  assert.ok(r.status === 400 || r.status === 415, `form post refused: ${r.status}`);
  r = await rawPost(P, { headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: 'https://evil.example.com', Host: host }, body: body('o-plain') });
  assert.equal(r.status, 415);
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com', Host: host }, body: body('o-evil') });
  assert.equal(r.status, 403);
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: 'null', Host: host }, body: body('o-null') });
  assert.equal(r.status, 403);
  for (const t of ['o-form', 'o-plain', 'o-evil', 'o-null']) assert.equal(count(t), '0', t);
  // curl: no Origin at all.
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Host: host }, body: body('o-curl') });
  assert.equal(r.status, 200, r.text);
  // Our own page on this server.
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: BASE, Host: host }, body: body('o-own') });
  assert.equal(r.status, 200, r.text);
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: 'https://handprotocol.org', Host: host }, body: body('o-site') });
  assert.equal(r.status, 200, r.text);
  // A deploy preview: the page and the function share its host. No URL env names it here.
  const preview = 'deploy-preview-12--handprotocol.netlify.app';
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: `https://${preview}`, Host: preview }, body: body('o-preview') });
  assert.equal(r.status, 200, r.text);
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: 'https://deploy-preview-13--handprotocol.netlify.app', Host: preview }, body: body('o-preview-other') });
  assert.equal(r.status, 403, 'another preview posting to this one');
  // localhost: allowed on its own host, refused against another.
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${new URL(BASE).port}`, Host: `localhost:${new URL(BASE).port}` }, body: body('o-localhost') });
  assert.equal(r.status, 200, r.text);
  r = await rawPost(P, { headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:9', Host: host }, body: body('o-localhost-other') });
  assert.equal(r.status, 403);
  // Signed-in actions (the token is the proof) take what old tabs send.
  const s = await signup('o-token');
  r = await rawPost(P, { headers: { 'Content-Type': 'text/plain', Host: host }, body: JSON.stringify({ action: 'me', v: 2, token: s.token }) });
  assert.equal(r.status, 200);
  // The agent endpoint: same Origin rule.
  const M = '/.netlify/functions/learn-mcp';
  const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  r = await rawPost(M, { headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Origin: 'https://evil.example.com', Host: host }, body: rpc });
  assert.equal(r.status, 403);
  r = await rawPost(M, { headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Origin: `https://${preview}`, Host: preview }, body: rpc });
  assert.equal(r.status, 401, 'past the Origin check, then no token');
});

test('equal timing: unknown email and wrong passcode (20 each, real scrypt)', async () => {
  await signup('timing');
  const unknown = [];
  const wrong = [];
  const time = async (b) => { const t0 = performance.now(); const r = await api(b, { ip: freshIp() }); assert.equal(r.status, 401); return performance.now() - t0; };
  for (let i = 0; i < 20; i++) {
    unknown.push(await time({ action: 'login', v: 2, email: email(`ghost-${i}`), passcode: 'river-otter-42' }));
    wrong.push(await time({ action: 'login', v: 2, email: email('timing'), passcode: `wrong-${i}-x` }));
  }
  const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const mu = med(unknown);
  const mw = med(wrong);
  fs.writeFileSync(path.join(process.env.LEARN_E2E_DIR || '/tmp', 'timing.txt'), `unknown median ${mu.toFixed(1)} ms, wrong passcode median ${mw.toFixed(1)} ms\nunknown ${unknown.map((x) => x.toFixed(0)).join(' ')}\nwrong ${wrong.map((x) => x.toFixed(0)).join(' ')}\n`);
  assert.ok(Math.abs(mu - mw) < Math.max(15, 0.25 * Math.max(mu, mw)), `medians ${mu.toFixed(1)} vs ${mw.toFixed(1)} ms`);
});

test('weak passcodes are refused with a message a learner can act on', async () => {
  const try1 = (pass, tag) => api({ action: 'signup', v: 2, course: 'claude-code', name: 'Weak', email: email(tag), passcode: pass }, { ip: freshIp() });
  const weak = [['123456', 'w1'], ['PASSWORD', 'w2'], ['zzzzzzz', 'w3'], ['qwerty123', 'w4'], ['password123', 'w7'],
    ['football', 'w8'], ['abcd1234', 'w9'], ['asdf1234', 'w10'], ['weak2024', 'weak']];
  for (const [pass, tag] of weak) {
    const r = await try1(pass, tag);
    assert.equal(r.status, 400, pass);
    assert.match(r.json.error, /^That passcode is easy to guess\. Avoid a common word or name with numbers added, keyboard or counting runs like qwerty or 1234, and your own name or email\./, pass);
  }
  const short = await try1('abc12', 'w5');
  assert.equal(short.json.error, 'Pick a passcode of at least 6 characters.');
  assert.equal((await try1('river-stone-9', 'w6')).status, 200);
});

test('coach token: wrong and right password, token use, tampering, expiry, an old tab with a raw password', async () => {
  const c = (body) => api({ action: 'coach', ...body }, { ip: freshIp() });
  const only101 = await signup('coach-101', { course: 'claude-code-101' });
  const onlyNew = await signup('coach-new');
  let r = await c({ v: 2, course: 'claude-code', password: 'not-it' });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, 'Wrong password.');
  r = await c({ v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD });
  assert.equal(r.status, 200);
  const tok = r.json.coach_token;
  assert.match(tok, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(!tok.includes(ENV.COACH_PASSWORD));
  const before = sql("select count(*) from command.rate_hits where bucket='learn:coach:ip'");
  r = await c({ v: 2, course: 'claude-code', coach_token: tok });
  assert.equal(r.status, 200, 'the token alone signs the coach in');
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:coach:ip'"), before, 'a token use is not a password try');
  assert.ok(r.json.learners.some((l) => l.id === onlyNew.learner.id));
  assert.ok(!r.json.learners.some((l) => l.id === only101.learner.id), 'one course only');
  r = await c({ v: 2, course: 'claude-code', coach_token: tok.slice(0, -2) + (tok.endsWith('AA') ? 'BB' : 'AA') });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, 'Please sign in again.');
  const now = Math.floor(Date.now() / 1000);
  r = await c({ v: 2, course: 'claude-code', coach_token: forgeCoachToken(now - 5) });
  assert.equal(r.status, 401, 'expired five seconds ago');
  assert.equal(r.json.error, 'Please sign in again.');
  r = await c({ v: 2, course: 'claude-code', coach_token: forgeCoachToken(now + 30) });
  assert.equal(r.status, 200, 'thirty seconds left');
  r = await c({ v: 2, course: 'claude-code', coach_token: forgeCoachToken(now + 13 * 3600) });
  assert.equal(r.status, 200, 'the server trusts its own signature on the expiry (a token is only ever made by the server)');
  // An expired token with the password beside it (the page keeps neither, but an old tab might): the password wins.
  r = await c({ v: 2, course: 'claude-code', coach_token: forgeCoachToken(now - 5), password: ENV.COACH_PASSWORD });
  assert.equal(r.status, 200);
  // An old coach tab: raw password, no course, no v.
  r = await c({ password: ENV.COACH_PASSWORD });
  assert.equal(r.status, 200);
  assert.equal(r.json.course, 'claude-code-101');
  assert.ok(r.json.learners.some((l) => l.id === only101.learner.id));
  assert.ok(!r.json.learners.some((l) => l.id === onlyNew.learner.id));
  assert.ok(r.json.lessons && r.json.lessons['00-welcome'], 'the old page still gets its lesson titles');
});

test('coach: 150 wrong passwords from six networks raise one alert and never lock out the right password', async () => {
  resetLimits();
  const ok = await api({ action: 'coach', v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD }, { ip: freshIp() });
  const tok = ok.json.coach_token;
  for (let net = 0, n = 0; net < 6; net++) {
    const ip = freshIp();
    for (let i = 0; i < 25; i++, n++) {
      const r = await api({ action: 'coach', password: `guess-${n}` }, { ip });
      assert.equal(r.status, 401, `try ${n + 1}`);
    }
  }
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:coach:alert'"), '1', 'one alert for the hour');
  const right = await api({ action: 'coach', v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD }, { ip: freshIp() });
  assert.equal(right.status, 200, 'the right password always opens the coach view');
  const still = await api({ action: 'coach', v: 2, course: 'claude-code', coach_token: tok }, { ip: freshIp() });
  assert.equal(still.status, 200, 'a coach already signed in is not locked out by guessing');
  resetLimits();
});

test('one site-wide alert budget: held alerts are recorded, one summary, stuck keeps its reserve', async () => {
  resetLimits();
  const a = await signup('budget-a');
  const b = await signup('budget-b');
  sql("insert into command.rate_hits (bucket, key) select 'learn:alert:all', 'site' from generate_series(1, 150)");
  const done = await api({ action: 'progress', v: 2, course: 'claude-code', token: a.token, lesson: 'setup', status: 'complete' });
  assert.equal(done.status, 200);
  const held = sqlJson(`select detail from command.course_events where learner_id='${a.learner.id}' and kind='complete'`);
  assert.equal(held[0].detail.alert, 'held', 'the module complete ping is held and recorded');
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:alert:held-summary'"), '1');
  // The reserve is for an account ten minutes old or more (fix round 3).
  sql(`update command.course_learners set created_at = now() - interval '1 hour' where id='${a.learner.id}'`);
  const stuck = await api({ action: 'stuck', v: 2, course: 'claude-code', token: a.token, lesson: 'setup', note: 'help' });
  assert.equal(stuck.json.alerted, true, 'a stuck alert uses its reserve');
  sql("insert into command.rate_hits (bucket, key) select 'learn:alert:stuck-reserve', 'site' from generate_series(1, 30)");
  const busy = await api({ action: 'stuck', v: 2, course: 'claude-code', token: b.token, lesson: 'setup' });
  assert.equal(busy.status, 200);
  assert.equal(busy.json.alerted, false);
  assert.equal(busy.json.held, 'busy');
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:alert:held-summary'"), '1', 'still one summary');
  resetLimits();
});

test('workshop day: 20 sign-ups behind one router, three typos first, all in', async () => {
  resetLimits();
  const ip = freshIp();
  const typos = [{ passcode: '123456' }, { email: 'not-an-email' }, { name: '' }];
  for (let i = 0; i < 20; i++) {
    if (i >= 17) {
      const bad = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'Class', email: email(`class-typo-${i}`), passcode: 'river-otter-42', ...typos[i - 17] }, { ip });
      assert.equal(bad.status, 400);
    }
    const r = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'Class', email: email(`class-${i}`), passcode: 'river-otter-42' }, { ip });
    assert.equal(r.status, 200, `person ${i + 1}: ${r.text}`);
    assert.equal(r.json.welcome_email, 'none', 'email is not set up on the stack, and the answer says so');
  }
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:signup:ip'"), '20', 'typos took no slot');
  resetLimits();
});

test('agent tokens: sign out everywhere disconnects them; 90 days unused ends one with a clear message', async () => {
  resetLimits();
  const s = await signup('agent-end');
  const link = await api({ action: 'agent_link', v: 2, token: s.token, label: 'laptop' });
  assert.equal(link.status, 200);
  const call = (T) => mcp(T, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'learn_status', arguments: {} } }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } });
  const status = () => call(link.json.token);
  assert.equal((await status()).status, 200);
  const out = await api({ action: 'signout', v: 2, token: s.token, everywhere: true });
  assert.equal(out.status, 200);
  assert.equal(out.json.agents_disconnected, 1);
  assert.equal((await status()).status, 401, 'the agent token ends with the sessions');
  const s2 = await api({ action: 'login', v: 2, email: email('agent-end'), passcode: 'river-otter-42' });
  const link2 = await api({ action: 'agent_link', v: 2, token: s2.json.token });
  assert.equal((await call(link2.json.token)).status, 200);
  sql(`update command.course_agent_tokens set last_used_at = now() - interval '91 days' where learner_id='${s.learner.id}' and revoked_at is null`);
  const idle = await call(link2.json.token);
  assert.equal(idle.status, 401);
  assert.match(idle.text, /90 days/);
  assert.match(idle.text, /new code/);
  const list = await api({ action: 'agent_tokens', v: 2, token: s2.json.token });
  assert.equal(list.json.tokens.length, 0, 'an idle token is not listed as connected');
  resetLimits();
});

test('pin cap: ten pins at once with one free slot answer truthfully', async () => {
  resetLimits();
  const s = await signup('pin-race');
  const id = s.learner.id;
  sql(`insert into command.course_pins (learner_id, course_key, lesson_key, anchor, resolved_at)
       select '${id}', 'claude-code', 'setup', 'filler-' || g, case when g = 1 then now() else null end from generate_series(1, 200) g`);
  const res = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    api({ action: 'pin', v: 2, course: 'claude-code', token: s.token, lesson: 'setup', anchor: `race-${i}` })));
  const saved = res.filter((r) => r.status === 200).length;
  assert.ok(res.every((r) => r.status === 200 || r.status === 409), res.map((r) => r.status).join(','));
  const kept = Number(sql(`select count(*) from command.course_pins where learner_id='${id}' and anchor like 'race-%' and resolved_at is null`));
  assert.equal(saved, kept, `answered saved ${saved}, kept ${kept}`);
  assert.equal(sql(`select count(*) from command.course_pins where learner_id='${id}'`), '200');
  resetLimits();
});

// ---------------------------------------------------------- fix round 3 --
// rate_hits keys as _ratelimit.js hashKey makes them.
const hk = (k) => crypto.createHash('sha256').update(k).digest('hex').slice(0, 40);
const fill = (bucket, key, n) => sql(`insert into command.rate_hits (bucket, key) select '${bucket}', '${key}' from generate_series(1, ${n})`);

test('r3 item 1: a 100 KB body is a quick 413, an over-long passcode or email a 400 or 401, before any limiter', async () => {
  resetLimits();
  const t0 = Date.now();
  const big = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'R', email: email('redos'), passcode: 'a' + '!'.repeat(100000) + 'a' });
  assert.equal(big.status, 413);
  assert.match(big.text, /too large/);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  const long = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'R', email: email('long-pass'), passcode: 'x9-'.repeat(43) + 'z' });
  assert.equal(long.status, 400);
  assert.match(long.json.error, /at most 128/);
  const display = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'R', email: `a<${email('victim')}>`, passcode: 'river-otter-42' });
  assert.equal(display.status, 400, 'a display-name address is refused');
  const login = await api({ action: 'login', v: 2, email: email('long-pass'), passcode: 'p'.repeat(1025) });
  assert.equal(login.status, 401);
  assert.equal(sql("select count(*) from command.rate_hits where bucket like 'learn:%'"), '0', 'no limiter touched');
});

test('r3 item 3: with the shared alert budget spent, a brand-new account is held, an established one uses the reserve once an hour', async () => {
  resetLimits();
  const fresh = await signup('r3-fresh');
  const old = await signup('r3-old');
  sql(`update command.course_learners set created_at = now() - interval '1 hour' where id='${old.learner.id}'`);
  fill('learn:alert:all', 'site', 150);
  const a = await api({ action: 'stuck', v: 2, course: 'claude-code', token: fresh.token, lesson: 'setup', note: 'flood' });
  assert.equal(a.status, 200);
  assert.equal(a.json.alerted, false);
  assert.equal(a.json.held, 'busy');
  const saved = sqlJson(`select detail from command.course_events where learner_id='${fresh.learner.id}' and kind='stuck'`);
  assert.equal(saved[0].detail.note, 'flood', 'the coach page still gets the note');
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:alert:stuck-reserve'"), '0', 'the reserve is untouched');
  const b = await api({ action: 'stuck', v: 2, course: 'claude-code', token: old.token, lesson: 'setup', note: 'real' });
  assert.equal(b.json.alerted, true);
  const c = await api({ action: 'stuck', v: 2, course: 'claude-code', token: old.token, lesson: 'context', note: 'again' });
  assert.equal(c.json.alerted, false, 'once an hour per account from the reserve');
  resetLimits();
});

test('r3 item 4: /56 keys for sign-up and spraying; a known learner still signs in; bad agent tokens never block a valid one', async () => {
  resetLimits();
  // Sign-up: 60 already taken from 2001:db8:5:0::/56.
  fill('learn:signup:ip', hk('ip:2001:db8:5:0::/56'), 60);
  const same56 = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'V6', email: email('v6-a'), passcode: 'river-otter-42' }, { ip: '2001:db8:5:7::1' });
  assert.equal(same56.status, 429, 'another /64 of the same /56');
  const next56 = await api({ action: 'signup', v: 2, course: 'claude-code', name: 'V6', email: email('v6-b'), passcode: 'river-otter-42' }, { ip: '2001:db8:5:100::1' });
  assert.equal(next56.status, 200, next56.text);
  // Sign-in: the room (a /56) is past 60 wrong tries.
  const room = '2001:db8:6:1::9';
  const known = await signup('v6-known', {}, room);
  const home = await signup('v6-home', {}, '192.0.2.200');
  fill('learn:login:ip', hk('ip:2001:db8:6:0::/56'), 60);
  const spray = await api({ action: 'login', v: 2, email: email('v6-nobody'), passcode: 'Austin2024' }, { ip: '2001:db8:6:2::1' });
  assert.equal(spray.status, 429, 'spraying stops at the /56');
  const me = await api({ action: 'login', v: 2, email: email('v6-known'), passcode: 'river-otter-42' }, { ip: '2001:db8:6:3::1' });
  assert.equal(me.status, 200, 'a learner who signed up in this room still signs in');
  const stranger = await api({ action: 'login', v: 2, email: email('v6-home'), passcode: 'river-otter-42' }, { ip: '2001:db8:6:3::1' });
  assert.equal(stranger.status, 429, 'an email never used on this network waits');
  void known; void home;
  // The agent endpoint: 250 bad-token calls, then a classmate on the same address.
  const s = await signup('v6-agent');
  const link = await api({ action: 'agent_link', v: 2, token: s.token, label: 'class' });
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const codes = {};
  for (let i = 0; i < 250; i++) {
    const r = await mcp('hl_' + 'B'.repeat(43), ping, { ip: '198.51.100.123' });
    codes[r.status] = (codes[r.status] || 0) + 1;
  }
  assert.deepEqual(codes, { 401: 200, 429: 50 });
  const good = await mcp(link.json.token, ping, { ip: '198.51.100.123' });
  assert.equal(good.status, 200, good.text);
  assert.equal(sql("select count(*) from command.rate_hits where bucket='learn:mcp:ip'"), '1', 'only the valid call took from the shared ceiling');
  resetLimits();
});

test('r3 item 5 and 6: coach sign-out ends the token; a bare final complete does not graduate, a passed quiz does', async () => {
  resetLimits();
  const c = await api({ action: 'coach', v: 2, course: 'claude-code', password: ENV.COACH_PASSWORD });
  assert.equal(c.status, 200);
  const out = await api({ action: 'coach_signout', v: 2, coach_token: c.json.coach_token });
  assert.deepEqual(out.json, { ok: true, ended: true });
  assert.equal((await api({ action: 'coach', v: 2, course: 'claude-code', coach_token: c.json.coach_token })).status, 401);
  const s = await signup('r3-grad');
  const fin = 'loop-engineering';
  await api({ action: 'progress', v: 2, course: 'claude-code', token: s.token, lesson: fin, status: 'complete' });
  const grad = () => sql(`select graduated_at is not null from command.course_enrollments where learner_id='${s.learner.id}' and course_key='claude-code'`);
  assert.equal(grad(), 'f');
  await api({ action: 'progress', v: 2, course: 'claude-code', token: s.token, lesson: fin, status: 'complete', checkpoint: { quiz: answersFor('claude-code', fin), tasks_done: 3 } });
  assert.equal(grad(), 't');
  resetLimits();
});
