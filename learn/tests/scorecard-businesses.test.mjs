// The audit scorecard gives results a sensible person agrees with: imaginary
// businesses (fixtures/scorecard-businesses.mjs) score in the range their
// story deserves and get the right first fix; items that do not apply
// (no website, no shop) neither count nor become fixes; the fix list runs by
// urgency, not area weight; "not sure" is its own list; scorecards saved
// before the change still load and score.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';
import { businesses } from './fixtures/scorecard-businesses.mjs';
import { scorecardForBrowser, validateScorecard } from '../lib/scorecard.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const DEF = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/local-audit/scorecard.json'), 'utf8'));
const BROWSER = scorecardForBrowser(DEF);
const items = DEF.areas.flatMap((a) => a.items.map((it) => ({ ...it, area: a.key })));
const byId = Object.fromEntries(items.map((it) => [it.id, it]));
const needsSite = (id) => [].concat(byId[id].if || []).some((c) => c.id === 'site-exists');
const LEVELS = DEF.urgency.map((u) => u.key);

describe('imaginary businesses score as common sense says', () => {
  for (const b of businesses) {
    test(`${b.name}: ${b.expect.min} to ${b.expect.max}`, () => {
      // The browser copy of the scorecard scores the same as the file.
      const r = core.scoreScorecard(BROWSER, b.answers);
      assert.deepEqual(r, core.scoreScorecard(DEF, b.answers));
      assert.ok(r.total >= b.expect.min && r.total <= b.expect.max, `${b.key} scored ${r.total}: ${b.why}`);
      assert.equal(r.complete, true, `${b.key} answers every question that applies`);
      assert.equal(r.fixes[0] ? r.fixes[0].id : null, b.expect.first);
      if (b.expect.urgent !== undefined) assert.equal(r.urgent, b.expect.urgent);
      // Fixes run by urgency: never a later level before an earlier one.
      const ranks = r.fixes.map((f) => LEVELS.indexOf(f.urgency));
      assert.deepEqual(ranks, [...ranks].sort((x, y) => x - y));
    });
  }

  test('the profile outweighs the website: no site but all else right beats a polished site nobody finds on the map', () => {
    const a = core.scoreScorecard(DEF, businesses.find((b) => b.key === 'A').answers);
    const b = core.scoreScorecard(DEF, businesses.find((x) => x.key === 'B').answers);
    assert.ok(a.total - b.total >= 20, `A ${a.total} vs B ${b.total}`);
  });

  test('the weights follow the course: profile, then reviews, then the website, then listings', () => {
    const w = Object.fromEntries(DEF.areas.map((a) => [a.key, a.weight]));
    const site = w.reach + w.page + w.speed;
    assert.ok(w.profile > w.reviews && w.reviews > w.listings && site > w.listings);
    assert.ok(w.profile + w.reviews > site, 'profile and reviews together count more than the website');
    assert.equal(DEF.urgentCap, 79);
  });
});

describe('no website, no shop: what does not apply is skipped', () => {
  const A = businesses.find((b) => b.key === 'A').answers;
  test('a business with no website is never told to fix a website detail; its first fix is getting a site', () => {
    const r = core.scoreScorecard(DEF, A);
    assert.deepEqual(r.fixes.map((f) => f.id), ['site-exists']);
    assert.match(r.fixes[0].fix, /simple one-page site/);
    assert.ok(r.fixes.every((f) => !needsSite(f.id)));
    for (const id of items.filter((it) => needsSite(it.id)).map((it) => it.id)) assert.ok(r.skipped.includes(id), id);
    // The page and speed areas are left out of the total, not scored zero.
    const page = r.areas.find((x) => x.key === 'page');
    assert.deepEqual([page.applies, page.of, page.skipped], [false, 0, 4]);
    // Old answers to skipped questions change nothing.
    const withOld = core.scoreScorecard(DEF, { ...A, 'page-title': 'n', 'speed-https': 'n', 'reach-phone-tap': 'u' });
    assert.equal(withOld.total, r.total);
    assert.deepEqual(withOld.fixes, r.fixes);
    assert.deepEqual(withOld.toFindOut, []);
  });
  test('the words agree with the maths: no website costs points, its detail questions do not', () => {
    const r = core.scoreScorecard(DEF, A);
    const withSite = core.scoreScorecard(DEF, { ...A, 'site-exists': 'y', ...Object.fromEntries(items.filter((it) => needsSite(it.id)).map((it) => [it.id, 'y'])) });
    assert.ok(r.total < withSite.total, 'no website costs points');
    // Every detail answer changes nothing once there is no website.
    const allNo = core.scoreScorecard(DEF, { ...A, ...Object.fromEntries(items.filter((it) => needsSite(it.id)).map((it) => [it.id, 'n'])) });
    assert.equal(allNo.total, r.total);
    const SAYS = /Having no website does cost points, since a website is one of the places people look, but none of the (website )?detail questions count/;
    const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8').replace(/\s+/g, ' ');
    assert.match(read('learn/content/local-audit/run-the-audit.html'), SAYS);
    assert.match(read('learn/content/local-audit/website-basics.html'), SAYS);
    assert.match(read('learn/lib/scorecard.mjs'), SAYS);
    assert.match(read('web/academy/learn.js'), /Having no website does cost points, since a website is one of the places people look, but none of the ' \+/);
    assert.match(byId['site-exists'].how, /No website does cost points.*none of the website detail questions count/);
    for (const f of ['run-the-audit.html', 'website-basics.html', 'scorecard.json']) {
      assert.doesNotMatch(read(`learn/content/local-audit/${f}`), /do not count against/i, f);
    }
  });
  test('a website "not sure" keeps every website question open', () => {
    const r = core.scoreScorecard(DEF, { ...A, 'site-exists': 'u' });
    assert.equal(r.complete, false);
    assert.deepEqual(r.skipped, ['gbp-service-area', 'gbp-address-hidden'], 'only the shop answer skips anything');
  });
  test('a business customers never visit skips the street address; a shop skips the service area', () => {
    assert.deepEqual(core.scorecardApplies(DEF, { 'biz-visit': 'n' }), { 'gbp-address-right': 'skip', 'gbp-pin-right': 'skip' });
    assert.deepEqual(core.scorecardApplies(DEF, { 'biz-visit': 'y' }), { 'gbp-service-area': 'skip', 'gbp-address-hidden': 'skip' });
    assert.deepEqual(core.scorecardApplies(DEF, { 'biz-visit': 'u' }), {});
  });
  test('not on the map: profile and review questions wait, count as No, and only "get on the map" is listed', () => {
    const r = core.scoreScorecard(DEF, businesses.find((b) => b.key === 'B').answers);
    assert.equal(r.areas.find((a) => a.key === 'reviews').score, 0);
    assert.ok(r.fixes.every((f) => !f.id.startsWith('rev-link') && !f.id.startsWith('gbp-') || f.id === 'gbp-exists'));
    assert.equal(r.fixes.filter((f) => byId[f.id].area === 'profile' || byId[f.id].area === 'reviews').length, 1);
  });
  test('the "do customers visit" fact never scores and is never a fix, but "not sure" is something to find out', () => {
    const base = businesses.find((b) => b.key === 'E').answers;
    assert.equal(core.scoreScorecard(DEF, { ...base, 'biz-visit': 'n' }).total, 100);
    const unsure = core.scoreScorecard(DEF, { ...base, 'biz-visit': 'u' });
    assert.ok(unsure.toFindOut.some((f) => f.id === 'biz-visit'));
    assert.ok(!unsure.fixes.some((f) => f.id === 'biz-visit'));
  });
});

describe('not sure is a list to find out, not a silent fail', () => {
  const C = businesses.find((b) => b.key === 'C').answers;
  test('the plumber\'s not-sure answers are listed, most urgent first, with how to find out, and the best case is shown', () => {
    const r = core.scoreScorecard(DEF, C);
    assert.deepEqual(r.toFindOut.map((f) => f.id), ['reach-phone-true', 'list-social', 'list-apple-phone', 'speed-loads', 'list-apple', 'page-description']);
    assert.ok(r.toFindOut.every((f) => f.how));
    assert.equal(r.unsure, 6);
    assert.ok(r.best > r.total);
  });
});

describe('an urgent problem caps the total', () => {
  test('a near-perfect business with a wrong profile number stops at the cap, and the cap lifts once it is fixed', () => {
    const E = businesses.find((b) => b.key === 'E').answers;
    const r = core.scoreScorecard(DEF, { ...E, 'gbp-phone-right': 'n' });
    assert.equal(r.total, 79);
    assert.equal(r.capped, true);
    assert.equal(r.fixes[0].id, 'gbp-phone-right');
    assert.equal(core.scoreScorecard(DEF, E).capped, false);
    // Low scores are not touched by the cap.
    assert.equal(core.scoreScorecard(DEF, businesses.find((b) => b.key === 'C').answers).capped, false);
  });
});

describe('"not sure" on something that can lose a caller is not a pass', () => {
  const E = businesses.find((b) => b.key === 'E').answers;
  test('an unconfirmed profile phone holds the total at the cap; it leads the things to find out; best shows the way up', () => {
    const r = core.scoreScorecard(DEF, { ...E, 'gbp-phone-right': 'u' });
    assert.equal(r.total, 79);
    assert.equal(r.capped, true);
    assert.equal(r.unknownUrgent, 1);
    assert.equal(r.urgent, 0);
    assert.equal(r.best, 100, 'once it is confirmed right, nothing holds the score');
    assert.deepEqual(r.fixes, []);
    assert.equal(r.toFindOut[0].id, 'gbp-phone-right');
    // Found out: right lifts the cap, wrong keeps it as a fix.
    assert.equal(core.scoreScorecard(DEF, { ...E, 'gbp-phone-right': 'y' }).total, 100);
    const wrong = core.scoreScorecard(DEF, { ...E, 'gbp-phone-right': 'n' });
    assert.deepEqual([wrong.total, wrong.best, wrong.fixes[0].id], [79, 79, 'gbp-phone-right']);
  });
  test('a not-sure that is not urgent, or a low score, is not capped', () => {
    const r = core.scoreScorecard(DEF, { ...E, 'page-description': 'u' });
    assert.equal(r.unknownUrgent, 0);
    assert.equal(r.capped, false);
    assert.ok(r.total > 79);
    const all = core.scoreScorecard(DEF, Object.fromEntries(items.map((it) => [it.id, 'u'])));
    assert.deepEqual([all.total, all.capped], [0, false]);
    assert.ok(all.unknownUrgent > 0);
  });
});

describe('scorecards saved before this change still load', () => {
  // The 22 answers an earlier scorecard saved (old ids, some now split or
  // moved), plus ids that no longer exist and junk values.
  const OLD = {
    a: {
      'gbp-verified': 'y', 'gbp-details-true': 'y', 'gbp-photos-real': 'n', 'gbp-address-right': 'y',
      'rev-link': 'y', 'rev-recent': 'n', 'rev-replies': 'u', 'rev-site-link': 'n',
      'reach-contact-path': 'y', 'reach-phone-tap': 'n', 'reach-phone-true': 'y', 'reach-no-leftovers': 'y',
      'page-title': 'n', 'page-description': 'u', 'page-place': 'y', 'page-search-console': 'n',
      'list-match': 'y', 'list-bing-apple': 'n', 'list-social': 'y',
      'speed-https': 'y', 'speed-phone-layout': 'y', 'speed-loads': 'u',
      'gone-item': 'y', 'rev-count': 'maybe',
    },
    biz: 'Taco Stand', date: '2026-11-30', at: '2026-11-30T10:00:00Z',
  };
  test('every old id is still in the scorecard', () => {
    for (const id of Object.keys(OLD.a).filter((k) => k !== 'gone-item' && k !== 'rev-count')) assert.ok(byId[id], id);
  });
  test('they normalize, score and list without throwing; the new questions are simply unanswered', () => {
    const saved = core.normalizeScorecard(OLD, BROWSER);
    assert.equal(saved.a['gone-item'], undefined);
    assert.equal(saved.a['rev-count'], undefined);
    const r = core.scoreScorecard(BROWSER, saved.a);
    assert.equal(r.complete, false);
    // Open: gbp-exists, biz-visit, the profile phone, name, category, pin,
    // service area, hidden address, review count, site-exists, the profile's
    // website link, the hours on the site, Apple Maps and its phone (Bing's
    // phone is skipped: the old card said not on Bing).
    assert.equal(r.of - r.answered, 14);
    assert.ok(r.total > 0 && r.total < 100);
    assert.equal(r.fixes[0].id, 'reach-phone-tap');
    assert.ok(r.toFindOut.some((f) => f.id === 'rev-replies'));
  });
  test('answers to the questions that were split keep their narrower meaning; the new halves wait for an answer', () => {
    // Before: "on Bing with the right phone", "street address with the pin right",
    // "address hidden with towns listed", "in Apple Maps with the right phone".
    const shop = core.scoreScorecard(BROWSER, core.normalizeScorecard({ a: { 'biz-visit': 'y', 'gbp-exists': 'y', 'gbp-address-right': 'y', 'list-bing-apple': 'y', 'list-apple': 'n' } }, BROWSER).a);
    assert.ok(!shop.skipped.includes('gbp-pin-right') && !shop.skipped.includes('list-bing-phone'), 'pin and Bing phone are asked');
    assert.ok(shop.skipped.includes('list-apple-phone'), 'not in Apple Maps: its phone question does not apply');
    assert.ok(!shop.fixes.some((f) => ['gbp-pin-right', 'list-bing-phone', 'list-apple-phone'].includes(f.id)), 'an unanswered half is never a fix');
    const mobile = core.scoreScorecard(BROWSER, { 'biz-visit': 'n', 'gbp-exists': 'y', 'gbp-service-area': 'y' });
    assert.ok(mobile.skipped.includes('gbp-pin-right') && !mobile.skipped.includes('gbp-address-hidden'));
  });
  test('an empty, missing or broken saved scorecard scores 0 and never throws', () => {
    for (const bad of [null, undefined, {}, { a: null }, { a: [] }, { a: 'y' }, 'text', 42]) {
      const r = core.scoreScorecard(BROWSER, core.normalizeScorecard(bad, BROWSER).a);
      assert.equal(r.total, 0);
      assert.equal(r.answered, 0);
    }
    assert.doesNotThrow(() => core.scoreScorecard({ areas: [{ key: 'x', weight: 1, items: [{ id: 'a', if: 'nonsense' }, { id: 'b', if: [null, { id: 3 }] }] }] }, { a: 'y' }));
  });
});

describe('every question can be answered on a phone in about a minute', () => {
  test('one question each, with a short how-to that needs only a phone or a browser', () => {
    for (const it of items) {
      assert.match(it.text, /\?$/, `${it.id} is a question`);
      assert.ok(it.text.length <= 120, `${it.id} is short (${it.text.length})`);
      assert.ok(it.how.length <= 260, `${it.id} how is short (${it.how.length})`);
      assert.doesNotMatch(it.text, /\band (avoid|does|is)\b|, and |, with the |with the right/i, `${it.id} asks one thing`);
      assert.doesNotMatch(it.how, /laptop|desktop|terminal|install/i, `${it.id} needs only a phone`);
      if (it.scored !== false) assert.ok(LEVELS.includes(it.urgency), `${it.id} has an urgency`);
    }
  });
  test('the scorecard is valid', () => {
    assert.deepEqual(validateScorecard(DEF, { key: 'local-audit', modules: JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8')).courses.find((c) => c.key === 'local-audit').modules }), []);
  });
});

// The second reviewer's businesses (battle round 2), built the way the
// reviewer built them: every question the same answer, then a few changed.
// H is the realistic Android case: no iPhone, so both Apple questions are
// Not sure.
describe('the second reviewer\'s businesses score sensibly, with the right first fix', () => {
  const ids = items.map((it) => it.id);
  const mk = (base, over = {}) => ({ ...Object.fromEntries(ids.map((id) => [id, base])), ...over });
  const R2 = [
    ['A no website, all else right (shop)', mk('y', { 'site-exists': 'n' }), [70, 80], 'site-exists'],
    ['A2 the same, a mobile business', mk('y', { 'site-exists': 'n', 'biz-visit': 'n' }), [70, 80], 'site-exists'],
    ['B polished site, not on Maps', mk('y', { 'gbp-exists': 'n', 'list-bing-apple': 'n', 'list-apple': 'n' }), [30, 45], 'gbp-exists'],
    ['C typical plumber', mk('y', {
      'biz-visit': 'n', 'gbp-service-area': 'n', 'gbp-details-true': 'u', 'gbp-photos-real': 'n', 'rev-link': 'n', 'rev-count': 'n', 'rev-recent': 'n', 'rev-replies': 'n',
      'reach-phone-tap': 'n', 'reach-no-leftovers': 'n', 'rev-site-link': 'n', 'page-title': 'n', 'page-description': 'n', 'page-place': 'n', 'page-search-console': 'n',
      'speed-phone-layout': 'n', 'speed-https': 'n', 'speed-loads': 'n', 'list-match': 'n', 'list-bing-apple': 'n', 'list-apple': 'u', 'list-apple-phone': 'u',
    }), [30, 45], 'reach-phone-tap'],
    ['D brand new, nothing online', mk('n', { 'biz-visit': 'n', 'list-social': 'y' }), [0, 10], 'gbp-exists'],
    ['E mobile, everything right', mk('y', { 'biz-visit': 'n' }), [100, 100], null],
    ['F strong profile, wrong phone on site', mk('y', { 'reach-phone-true': 'n' }), [79, 79], 'reach-phone-true'],
    ['G everything right, shop', mk('y'), [100, 100], null],
    ['H everything right, Android owner', mk('y', { 'list-apple': 'u', 'list-apple-phone': 'u' }), [90, 99], null],
    ['I all not sure', mk('u'), [0, 0], null],
    ['J strong but no reviews yet', mk('y', { 'rev-count': 'n', 'rev-recent': 'n', 'rev-replies': 'n' }), [75, 85], 'rev-count'],
    ['K wrong hours only', mk('y', { 'gbp-details-true': 'n' }), [79, 79], 'gbp-details-true'],
    ['L perfect except 19 reviews', mk('y', { 'rev-count': 'n' }), [90, 96], 'rev-count'],
    ['M not secure only', mk('y', { 'speed-https': 'n' }), [95, 99], 'speed-https'],
  ];
  for (const [name, answers, [min, max], first] of R2) {
    test(`${name}: ${min} to ${max}, first fix ${first}`, () => {
      const r = core.scoreScorecard(BROWSER, answers);
      assert.ok(r.total >= min && r.total <= max, `${name} scored ${r.total}`);
      assert.equal(r.fixes[0] ? r.fixes[0].id : null, first);
    });
  }
  test('C, the plumber: a not-sure on the hours is something to find out first, but a low score is not capped', () => {
    const r = core.scoreScorecard(BROWSER, R2[3][1]);
    assert.deepEqual(r.fixes.slice(0, 3).map((f) => f.id), ['reach-phone-tap', 'speed-phone-layout', 'gbp-photos-real']);
    assert.ok(r.unknownUrgent >= 1);
    assert.equal(r.capped, false);
  });
  test('H, the Android owner: an Apple Maps phone nobody could check is something to find out, but it does not hold the score at 79', () => {
    const r = core.scoreScorecard(BROWSER, R2[8][1]);
    assert.deepEqual([r.capped, r.unknownUrgent, r.urgent, r.best], [false, 0, 0, 100]);
    assert.ok(r.total >= 90 && r.total < 100, `scored ${r.total}`);
    assert.deepEqual(r.toFindOut.map((f) => f.id), ['list-apple-phone', 'list-apple']);
    assert.match(byId['list-apple'].how, /answer Not sure/);
    assert.match(byId['list-apple-phone'].how, /Ask someone who has one/);
    // The same for the Bing phone; only the two listing phone checks are marked.
    const bing = core.scoreScorecard(BROWSER, mk('y', { 'list-bing-phone': 'u' }));
    assert.deepEqual([bing.capped, bing.unknownUrgent, bing.toFindOut.map((f) => f.id)], [false, 0, ['list-bing-phone']]);
    assert.deepEqual(items.filter((it) => it.unsureCaps === false).map((it) => it.id), ['list-bing-phone', 'list-apple-phone']);
    // A wrong number there is still a fix that holds the score.
    const wrong = core.scoreScorecard(BROWSER, mk('y', { 'list-apple-phone': 'n' }));
    assert.deepEqual([wrong.total, wrong.capped, wrong.fixes[0].id], [79, true, 'list-apple-phone']);
    // Every other urgent not-sure still holds it (the profile phone above, and each one here).
    for (const it of items.filter((x) => x.urgency === LEVELS[0] && x.scored !== false && x.unsureCaps !== false)) {
      const u = core.scoreScorecard(BROWSER, mk('y', { [it.id]: 'u' }));
      assert.deepEqual([u.total, u.capped, u.unknownUrgent], [79, true, 1], it.id);
    }
  });
  test('unsureCaps may only be false', () => {
    const course = { key: 'local-audit', modules: JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8')).courses.find((c) => c.key === 'local-audit').modules };
    const bad = JSON.parse(JSON.stringify(DEF));
    bad.areas[0].items[0].unsureCaps = true;
    assert.ok(validateScorecard(bad, course).some((e) => /unsureCaps may only be false/.test(e)));
  });
});
