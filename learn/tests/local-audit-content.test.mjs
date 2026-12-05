// The local-audit lessons keep their doors honest: shared and owner text
// never leans on HAND's tool; the owner can fix things, not only find them
// (do-it-yourself steps and a message to copy where someone else runs the
// site); claims keep their named, dated source; the baseline answers are not
// all one letter; the "four facts" achievement matches Module 06.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const LESSONS = JSON.parse(fs.readFileSync(path.join(REPO, 'netlify/functions/_learn-lessons.json'), 'utf8'));
const COURSE = LESSONS.courses['local-audit'];
const read = (f) => fs.readFileSync(path.join(REPO, 'learn/content/local-audit', f), 'utf8');

// The text a door sees in one module, sections only.
function doorText(mod, door) {
  return mod.sections
    .filter((s) => core.doorVisible(s.door, door))
    .map((s) => core.lessonTextForDoor(s.text, door))
    .join('\n');
}
const mod = (key) => COURSE.modules.find((m) => m.key === key);

describe('door discipline', () => {
  test('the owner door never reads about HAND\'s tool, its commands or a terminal', () => {
    // Start here describes both doors side by side, tool included, on purpose.
    for (const m of COURSE.modules.filter((x) => x.key !== 'start-here')) {
      const text = doorText(m, 'owner');
      assert.doesNotMatch(text, /HAND's (audit |outreach )?tools?\b|seo\.mjs|--lab|--psi|Claude Code|netlify\.app/, m.key);
    }
  });
  test('the rep door still gets the tool where it helps', () => {
    assert.match(doorText(mod('run-the-audit'), 'rep'), /seo\.mjs audit/);
    assert.match(doorText(mod('website-basics'), 'rep'), /local-contact-path/);
  });
});

describe('the owner can fix, not only find', () => {
  test('website and search steps say what to do on a site builder, with a message to send if someone else runs the site', () => {
    for (const key of ['website-basics', 'seo-basics']) {
      const text = doorText(mod(key), 'owner');
      assert.match(text, /To (fix it|change them) yourself/, key);
      assert.match(text, /Copy and send to whoever runs your website/, key);
    }
    assert.doesNotMatch(doorText(mod('seo-basics'), 'owner'), /Send the code to whoever runs your site and ask them to publish it\./);
  });
  test('the profile module shows how to change the phone, the hours and the photos', () => {
    const text = doorText(mod('google-business-profile'), 'owner');
    assert.match(text, /Edit profile/);
    assert.match(text, /Add photo/);
    assert.match(text, /Get verified/);
  });
  test('steps that need a computer say so', () => {
    assert.match(doorText(mod('reviews'), 'owner'), /QR code only on a computer/);
    assert.match(doorText(mod('seo-basics'), 'owner'), /easiest on a computer/);
    assert.match(doorText(mod('listings'), 'owner'), /easiest on a computer/);
  });
  test('the owner leaves Module 08 with a Monday list; the rep with words for a low score', () => {
    assert.match(doorText(mod('audit-to-action'), 'owner'), /Your Monday list/);
    const rep = doorText(mod('audit-to-action'), 'rep');
    assert.match(rep, /Do not open with the total/);
    assert.match(rep, /The score looks low mostly because there is no website yet/);
  });
});

describe('labels and sources', () => {
  test('no button names Google\'s help does not use', () => {
    const all = fs.readdirSync(path.join(REPO, 'learn/content/local-audit')).filter((f) => f.endsWith('.html')).map(read).join('\n');
    assert.doesNotMatch(all, /<strong>Ask for reviews<\/strong>|<strong>Copy link<\/strong>|Tap <strong>Verify<\/strong>/);
    assert.doesNotMatch(all, /Google usually asks for a short/);
    assert.doesNotMatch(all, /about the size of a short song/);
  });
  test('statistics keep a named, dated source in the sentence', () => {
    assert.match(read('reviews.html'), /BrightLocal Local Consumer Review Survey 2026, published\s+in February 2026/);
    assert.match(read('how-people-find-you.html'), /Whitespark[\s\S]{0,200}2026\s+Local Search Ranking Factors report \(published November 2025\)/);
    assert.match(read('reviews.html'), /Federal Trade\s+Commission \(FTC\), in effect since October 21, 2024/);
  });
});

describe('checkpoints, baseline and achievements', () => {
  test('the baseline\'s right answers are not all the same letter', () => {
    const b = JSON.parse(read('baseline.json'));
    const letters = b.questions.map((q) => q.knows);
    assert.ok(letters.filter((l) => l === 'a').length <= 7, letters.join(''));
    assert.ok(letters.includes('b'));
  });
  test('the four facts achievement names the four facts Module 06 teaches', () => {
    const a = JSON.parse(read('achievements.json'));
    const how = a.listings.find((x) => x.key === 'wrote-the-four-facts').how;
    assert.match(how, /place, phone, email and how to book/);
    assert.match(read('listings.html'), /<strong>The place\.<\/strong>[\s\S]*<strong>The phone\.<\/strong>[\s\S]*<strong>The email<\/strong>[\s\S]*<strong>How to book:<\/strong>/);
  });
});
