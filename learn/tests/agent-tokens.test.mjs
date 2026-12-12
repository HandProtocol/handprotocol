// learn-api's coding-agent tokens (agent_link, agent_tokens, agent_revoke),
// the token check learn-mcp uses, achievements in v2 state and the coach
// payload. Fake backend; no network.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { REPO, setup } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function sharedOf() {
  // The same copy the API loaded is not reachable; a fresh one reads the same fake env and fetch.
  return loadCjs(path.join(REPO, 'netlify/functions/_learn-shared.js'));
}

async function learner(h, extra = {}) {
  const s = await h.signup({ v: 2, ...extra });
  return { token: s.token, id: s.learner.id };
}

describe('agent_link', () => {
  test('returns the token once, stores only its hash, never logs it', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    const r = await h.call({ action: 'agent_link', v: 2, token: me.token, label: '  Laptop  ' });
    assert.equal(r.status, 200);
    assert.match(r.json.token, /^hl_[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(r.json.token.slice(3), 'base64url').length, 32);
    assert.deepEqual(Object.keys(r.json.created), ['id', 'label', 'created_at', 'last_used_at']);
    assert.equal(r.json.created.label, 'Laptop');
    const rows = h.backend.tables.course_agent_tokens;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].token_hash, sha(r.json.token));
    assert.equal(rows[0].learner_id, me.id);
    const everything = JSON.stringify({
      tables: { ...h.backend.tables, course_agent_tokens: rows.map(({ token_hash, ...rest }) => rest) },
      telegram: h.backend.telegram, emails: h.backend.emails, logs: h.logs, rest: h.backend.restCalls,
    });
    assert.ok(!everything.includes(r.json.token), 'the token is nowhere but the response');
    assert.ok(!everything.includes(r.json.token.slice(3)), 'not even its random part');
    const ev = h.backend.tables.course_events.find((e) => e.kind === 'agent_link');
    assert.deepEqual(ev.detail, { label: 'Laptop' });
  });

  test('two tokens differ; a label is capped at 60 characters; no label is null', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    const a = await h.call({ action: 'agent_link', v: 2, token: me.token, label: 'x'.repeat(200) });
    const b = await h.call({ action: 'agent_link', v: 2, token: me.token });
    assert.notEqual(a.json.token, b.json.token);
    assert.equal(a.json.created.label.length, 60);
    assert.equal(b.json.created.label, null);
    assert.equal(b.json.tokens.length, 2);
  });

  test('at most 5 live tokens; revoking one makes room', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    const made = [];
    for (let i = 0; i < 5; i++) {
      const r = await h.call({ action: 'agent_link', v: 2, token: me.token });
      assert.equal(r.status, 200);
      made.push(r.json.created.id);
    }
    const sixth = await h.call({ action: 'agent_link', v: 2, token: me.token });
    assert.equal(sixth.status, 409);
    assert.match(sixth.json.error, /Disconnect one first/);
    const rv = await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: made[0] });
    assert.equal(rv.status, 200);
    assert.equal(rv.json.tokens.length, 4);
    const again = await h.call({ action: 'agent_link', v: 2, token: me.token });
    assert.equal(again.status, 200);
  });

  test('rate limited per learner, and refuses when the limiter is down', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    h.backend.rate = (bucket) => (bucket === 'learn:agent:link' ? false : true);
    const r = await h.call({ action: 'agent_link', v: 2, token: me.token });
    assert.equal(r.status, 429);
    h.backend.rate = (bucket) => (bucket === 'learn:agent:link' ? 'error' : true);
    const down = await h.call({ action: 'agent_link', v: 2, token: me.token });
    assert.equal(down.status, 503);
    assert.equal(h.backend.tables.course_agent_tokens.length, 0);
    const call = h.backend.rateCalls.find((c) => c.bucket === 'learn:agent:link');
    assert.ok(!call.key.includes(me.id), 'the key is hashed');
  });

  test('needs a signed-in learner', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    for (const action of ['agent_link', 'agent_tokens', 'agent_revoke']) {
      const r = await h.call({ action, v: 2, token: 'nope' });
      assert.equal(r.status, 401, action);
    }
  });
});

describe('agent_tokens and agent_revoke', () => {
  test('lists live tokens without the token or its hash', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    await h.call({ action: 'agent_link', v: 2, token: me.token, label: 'One' });
    const two = await h.call({ action: 'agent_link', v: 2, token: me.token, label: 'Two' });
    await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: two.json.created.id });
    const r = await h.call({ action: 'agent_tokens', v: 2, token: me.token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.tokens.map((x) => x.label), ['One']);
    assert.deepEqual(Object.keys(r.json.tokens[0]), ['id', 'label', 'created_at', 'last_used_at']);
    assert.doesNotMatch(JSON.stringify(r.json), /token_hash|hl_/);
  });

  test('revoke sets revoked_at; a bad, unknown or other learner\'s id is refused', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    const other = await learner(h);
    const mine = await h.call({ action: 'agent_link', v: 2, token: me.token });
    const theirs = await h.call({ action: 'agent_link', v: 2, token: other.token });
    assert.equal((await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: 'x' })).status, 400);
    assert.equal((await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: crypto.randomUUID() })).status, 404);
    const cross = await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: theirs.json.created.id });
    assert.equal(cross.status, 404);
    assert.equal(h.backend.tables.course_agent_tokens.find((r) => r.id === theirs.json.created.id).revoked_at, null);
    const ok = await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: mine.json.created.id });
    assert.equal(ok.status, 200);
    assert.ok(h.backend.tables.course_agent_tokens.find((r) => r.id === mine.json.created.id).revoked_at);
    const twice = await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: mine.json.created.id });
    assert.equal(twice.status, 404);
  });
});

describe('checkAgentToken', () => {
  test('finds the learner; refuses malformed, unknown and revoked tokens', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const shared = sharedOf();
    const me = await learner(h);
    const made = await h.call({ action: 'agent_link', v: 2, token: me.token });
    const hit = await shared.checkAgentToken(made.json.token);
    assert.equal(hit.learner.id, me.id);
    assert.equal(hit.tokenId, made.json.created.id);
    for (const bad of [undefined, '', 'hl_short', me.token, `hl_${'A'.repeat(43)}`, `${made.json.token}x`]) {
      assert.equal(await shared.checkAgentToken(bad), null, String(bad).slice(0, 12));
    }
    await h.call({ action: 'agent_revoke', v: 2, token: me.token, id: made.json.created.id });
    assert.equal(await shared.checkAgentToken(made.json.token), null);
  });

  test('a malformed token never reaches the database', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const shared = sharedOf();
    const before = h.backend.restCalls.length;
    assert.equal(await shared.checkAgentToken('Bearer nonsense'), null);
    assert.equal(h.backend.restCalls.length, before);
  });

  test('writes last_used_at at most once a minute', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const shared = sharedOf();
    const me = await learner(h);
    const made = await h.call({ action: 'agent_link', v: 2, token: me.token });
    const patches = () => h.backend.restCalls.filter((c) => c.method === 'PATCH' && c.table === 'course_agent_tokens').length;
    await shared.checkAgentToken(made.json.token);
    await shared.checkAgentToken(made.json.token);
    await shared.checkAgentToken(made.json.token);
    assert.equal(patches(), 1);
    const row = h.backend.tables.course_agent_tokens[0];
    row.last_used_at = new Date(Date.now() - 61 * 1000).toISOString();
    await shared.checkAgentToken(made.json.token);
    assert.equal(patches(), 2);
    const list = await h.call({ action: 'agent_tokens', v: 2, token: me.token });
    assert.ok(list.json.tokens[0].last_used_at);
  });
});

describe('achievements in state and in the coach payload', () => {
  test('v2 me and login carry the learner\'s achievements, and only theirs', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    const other = await learner(h);
    h.backend.tables.course_achievements.push(
      { learner_id: me.id, course_key: 'claude-code', achievement_key: 'made-first-page', source: 'agent', note: 'Made hello.html and opened it.', created_at: new Date().toISOString() },
      { learner_id: other.id, course_key: 'claude-code', achievement_key: 'used-plan-mode', source: 'agent', note: 'x'.repeat(20), created_at: new Date().toISOString() },
    );
    const r = await h.call({ action: 'me', v: 2, token: me.token });
    assert.deepEqual(r.json.achievements.map((a) => a.achievement_key), ['made-first-page']);
    assert.deepEqual(Object.keys(r.json.achievements[0]), ['course_key', 'achievement_key', 'source', 'note', 'created_at']);
    const old = await h.call({ action: 'me', token: me.token });
    assert.equal(old.json.achievements, undefined, 'no v: today\'s shape');
  });

  test('the coach payload lists the course\'s achievements per learner', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    h.backend.tables.course_achievements.push(
      { learner_id: me.id, course_key: 'claude-code', achievement_key: 'made-first-page', source: 'agent', note: 'Made hello.html and opened it.', created_at: new Date().toISOString() },
      { learner_id: me.id, course_key: 'local-audit', achievement_key: 'other', source: 'agent', note: null, created_at: new Date().toISOString() },
    );
    // The coach view lists the learners enrolled in the course (a check-off enrolls them).
    await h.call({ action: 'enroll', v: 2, course: 'claude-code', token: me.token });
    const r = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: 'fake-coach-password' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.achievements.map((a) => [a.learner_id, a.achievement_key]), [[me.id, 'made-first-page']]);
  });

  test('a database without migration 066 is named in the log', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const me = await learner(h);
    delete h.backend.tables.course_achievements;
    const r = await h.call({ action: 'me', v: 2, token: me.token });
    assert.equal(r.status, 500);
    assert.ok(h.logs.some(([, line]) => /missing migration 066/.test(line) && /066_course_agent\.sql/.test(line)));
  });
});
