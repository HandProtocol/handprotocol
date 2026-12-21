// The fold of the old claude-code-101 course into claude-code, as core.js
// does it in the browser and learn-api: the status-merge rule (one case
// table, also checked against migration 065's acceptance file in
// migration-065.test.mjs), on-device progress, and the anchor hop.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const reg = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
const NEW = reg.courses.find((c) => c.legacy);
const LEGACY = NEW.legacy;
const COUNTS = core.legacySourceCounts(LEGACY);
const CASES = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/tests/fixtures/legacy-merge-cases.json'), 'utf8')).cases;

describe('mergeLegacyStatuses', () => {
  test('source counts come from the registry', () => {
    assert.deepEqual(COUNTS, { 'start-here': 2, setup: 1, prompting: 2, 'build-the-app': 3, 'loop-engineering': 1 });
    for (const m of ['context', 'connectors', 'skills', 'subagents']) assert.equal(COUNTS[m], undefined, m);
  });

  for (const c of CASES) {
    test(`${c.name}: ${JSON.stringify(c.rows)} -> ${c.expect}`, () => {
      for (const lesson of Object.keys(c.rows)) assert.equal(LEGACY.lessons[lesson], c.module, `${lesson} folds into ${c.module}`);
      assert.equal(core.mergeLegacyStatuses(Object.values(c.rows), COUNTS[c.module] || 0), c.expect);
    });
  }

  test('the case table reaches all four outcomes and no rows', () => {
    const seen = new Set(CASES.map((c) => c.expect));
    for (const s of ['stuck', 'complete', 'skipped', 'in_progress', null]) assert.ok(seen.has(s), String(s));
  });

  test('unknown statuses are ignored', () => {
    assert.equal(core.mergeLegacyStatuses(['done', 'complete'], 1), 'complete');
    assert.equal(core.mergeLegacyStatuses(['done'], 1), null);
    assert.equal(core.mergeLegacyStatuses(undefined, 1), null);
  });
});

describe('remapLocal', () => {
  const entry = (status, known, at = '2026-11-01T00:00:00.000Z') =>
    ({ status, checkpoint: known ? { known } : null, at });

  test('every case folds the same way on a device', () => {
    for (const c of CASES) {
      const lessons = {};
      for (const [k, s] of Object.entries(c.rows)) lessons[k] = entry(s);
      const out = core.remapLocal({ [LEGACY.course]: { door: null, baseline: null, lessons } }, LEGACY, COUNTS, NEW.key);
      const got = out[NEW.key] ? out[NEW.key].lessons[c.module] : undefined;
      if (c.expect === null) assert.equal(got, undefined, c.name);
      else assert.equal(got.status, c.expect, c.name);
    }
  });

  test('known sections follow the anchor map; a moved section alone starts no module', () => {
    const local = {
      [LEGACY.course]: {
        door: null, baseline: null,
        lessons: {
          '03-first-conversation': entry('complete', ['a-first-ask'], '2026-11-01T00:00:00.000Z'),
          '04-core-skills': entry('in_progress', ['fresh-sessions', 'slash-commands', 'plan-mode'], '2026-11-03T00:00:00.000Z'),
          '08-level-up': entry('complete', ['claude-md']),
        },
      },
    };
    const before = JSON.stringify(local);
    const out = core.remapLocal(local, LEGACY, COUNTS, NEW.key);
    assert.equal(JSON.stringify(local), before, 'input untouched');
    assert.deepEqual(out[LEGACY.course], local[LEGACY.course], 'old course kept');
    const lessons = out[NEW.key].lessons;
    assert.deepEqual(lessons.prompting, {
      status: 'in_progress', checkpoint: { known: ['a-first-ask', 'plan-mode'] }, at: '2026-11-03T00:00:00.000Z',
    });
    assert.deepEqual(lessons['loop-engineering'], { status: 'complete', checkpoint: null, at: '2026-11-01T00:00:00.000Z' });
    assert.equal(lessons.context, undefined, 'context is not started or completed by moved sections');
    assert.deepEqual(Object.keys(lessons).sort(), ['loop-engineering', 'prompting']);
  });

  test('nothing already saved for the new course is overwritten', () => {
    const mine = { status: 'in_progress', checkpoint: { known: ['x'] }, at: '2026-12-01T00:00:00.000Z' };
    const local = {
      [LEGACY.course]: { lessons: { '02-set-up': entry('complete'), '00-welcome': entry('complete'), '01-what-is-claude-code': entry('complete') } },
      [NEW.key]: { door: 'rep', baseline: { start: 'setup' }, lessons: { setup: mine }, extra: 1 },
    };
    const out = core.remapLocal(local, LEGACY, COUNTS, NEW.key);
    assert.deepEqual(out[NEW.key].lessons.setup, mine);
    assert.equal(out[NEW.key].lessons['start-here'].status, 'complete');
    assert.equal(out[NEW.key].door, 'rep');
    assert.deepEqual(out[NEW.key].baseline, { start: 'setup' });
    assert.equal(out[NEW.key].extra, 1);
    assert.equal(local[NEW.key].lessons['start-here'], undefined, 'input untouched');
  });

  test('no old progress, or bad input, changes nothing', () => {
    assert.deepEqual(core.remapLocal({}, LEGACY, COUNTS, NEW.key), {});
    assert.deepEqual(core.remapLocal(null, LEGACY, COUNTS, NEW.key), {});
    const only = { [NEW.key]: { lessons: {} } };
    assert.deepEqual(core.remapLocal(only, LEGACY, COUNTS, NEW.key), only);
    assert.deepEqual(core.remapLocal({ [LEGACY.course]: { lessons: { nope: entry('complete') } } }, LEGACY, COUNTS, NEW.key),
      { [LEGACY.course]: { lessons: { nope: entry('complete') } } });
  });
});

describe('legacyHop', () => {
  const mod = (key, sections) => ({ key, url: `/academy/claude-code/${key}/`, sections: sections.map((id) => ({ id, title: id })) });
  const REG = {
    retired: ['claude-code-101'],
    courses: [{
      key: 'claude-code',
      legacy: LEGACY,
      modules: [mod('start-here', ['welcome']), mod('prompting', ['a-first-ask', 'plan-mode']), mod('context', ['fresh-sessions', 'claude-md'])],
    }],
  };
  const hop = (page) => core.legacyHop(REG, { onPage: () => false, ...page });

  test('a moved section on the wrong module goes to its module', () => {
    assert.equal(hop({ course: 'claude-code', lesson: 'prompting', hash: '#fresh-sessions' }), '/academy/claude-code/context/#fresh-sessions');
  });
  test('a section on this page, an unknown hash or no hash stays', () => {
    assert.equal(hop({ course: 'claude-code', lesson: 'prompting', hash: '#plan-mode' }), null);
    assert.equal(hop({ course: 'claude-code', lesson: 'prompting', hash: '#checkpoint' }), null);
    assert.equal(hop({ course: 'claude-code', lesson: 'prompting', hash: '' }), null);
    assert.equal(core.legacyHop(REG, { course: 'claude-code', lesson: 'prompting', hash: '#claude-md', onPage: () => true }), null);
  });
  test('a cached page of the retired course goes to the mapped module', () => {
    assert.equal(hop({ course: 'claude-code-101', lesson: '04-core-skills', hash: '' }), '/academy/claude-code/prompting/');
    assert.equal(hop({ course: 'claude-code-101', lesson: '04-core-skills', hash: '#slash-commands' }), '/academy/claude-code/context/#slash-commands');
    assert.equal(hop({ course: null, lesson: '00-welcome', hash: '#intro' }), '/academy/claude-code/start-here/#intro');
  });
  test('while the old course is not retired, its pages stay', () => {
    const live = { ...REG, retired: [], courses: [...REG.courses, { key: 'claude-code-101', modules: [{ key: '04-core-skills', url: '/academy/04-core-skills/', sections: [] }] }] };
    assert.equal(core.legacyHop(live, { course: 'claude-code-101', lesson: '04-core-skills', hash: '#fresh-sessions', onPage: () => true }), null);
    assert.equal(core.legacyHop(live, { course: null, lesson: '04-core-skills', hash: '' }), null);
  });
  test('no registry or no lesson stays', () => {
    assert.equal(core.legacyHop(null, { lesson: 'x' }), null);
    assert.equal(core.legacyHop(REG, { course: 'claude-code', lesson: null, hash: '#fresh-sessions' }), null);
  });
});
