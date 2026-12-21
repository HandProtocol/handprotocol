// /academy/terms/ and /academy/about/ (2026-12-11): both are built and linked
// from every footer; the about page lists every chapter's sources, version
// and last-checked date from the chapters themselves; no built Learn page
// outside the courses about a named coding tool names an AI model; the
// share-time box is never ticked as built.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { REPO } from './helpers/fake-backend.mjs';
import { buildOutputs } from '../build.mjs';
import { loadRegistry, moduleUrl } from '../lib/registry.mjs';
import { chapterSources, sourceLinks, modelNamesIn, MODEL_NAMES, ABOUT_PAGE_NAMES } from '../lib/about.mjs';
import { checkedDate, withoutChecked, longDate } from '../lib/versions.mjs';
import { TERMS_DRAFT_NOTE, SHARE_TIME_TEXT, FOOTER_ABOUT } from '../lib/templates.mjs';
import fs from 'node:fs';
import path from 'node:path';

const TODAY = '2026-12-14';
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const pagesOf = (out) => [...out].filter(([rel]) => rel.endsWith('.html'));

// The registry with both marketing courses live, as they will be.
function marketingLive() {
  const reg = loadRegistry(REPO);
  for (const c of reg.courses) if (c.key === 'marketing-basics' || c.key === 'marketing-pro') c.status = 'live';
  return reg;
}

const asBuilt = buildOutputs(REPO, null, { today: TODAY });
const liveReg = marketingLive();
const live = buildOutputs(REPO, liveReg, { today: TODAY });

// Courses whose lessons teach a named coding tool: their pages, and their
// titles where other pages list them, are outside the no-model-names rule.
// koH decides whether they stay (see the branch report).
const TOOL_COURSES = ['claude-code-101', 'claude-code', 'local-audit'];

describe('the two pages are built', () => {
  test('terms and about are in the build, as written to web/academy', () => {
    for (const out of [asBuilt, live]) {
      assert.ok(out.has('web/academy/terms/index.html'));
      assert.ok(out.has('web/academy/about/index.html'));
    }
    assert.equal(read('web/academy/terms/index.html'), asBuilt.get('web/academy/terms/index.html'));
    assert.equal(read('web/academy/about/index.html'), asBuilt.get('web/academy/about/index.html'));
  });

  test('the terms carry the draft note as an HTML comment only', () => {
    const html = asBuilt.get('web/academy/terms/index.html');
    assert.ok(html.includes(TERMS_DRAFT_NOTE));
    const visible = html.replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(!/lawyer|not legal advice/i.test(visible.replace(/<[^>]+>/g, ' ').replace(/legal, or financial|legal or financial/g, '')));
  });

  test('the terms say who, what is free, what is collected, and how to see or delete it', () => {
    const html = asBuilt.get('web/academy/terms/index.html');
    for (const want of [
      '501(c)(3)', 'Austin, Texas', 'mailto:hand@handprotocol.org', 'no fee', 'no ads',
      'not professional, legal or financial advice', 'at your own risk', 'never sell', 'State of Texas',
      'id="what-we-collect"', 'id="your-data"', 'id="use"', 'id="changes"', 'id="law"', SHARE_TIME_TEXT,
    ]) assert.ok(html.includes(want), want);
  });

  test('every Learn page footer links both', () => {
    for (const [rel, html] of pagesOf(asBuilt)) assert.ok(html.includes(FOOTER_ABOUT), rel);
  });
});

describe('how these lessons are made', () => {
  test('lists every chapter of a live versioned course with all its sources, version and checked date', () => {
    const html = live.get('web/academy/about/index.html');
    let chapters = 0;
    let links = 0;
    for (const course of liveReg.courses.filter((c) => c.status === 'live' && c.versioned)) {
      const changes = JSON.parse(read(`learn/content/${course.key}/changes.json`));
      for (const m of course.modules) {
        const source = read(`learn/content/${course.key}/${m.key}.html`);
        const date = checkedDate(source);
        const block = new RegExp(`<details class="about__chapter" id="sources-of-${course.key}-${m.key}">([\\s\\S]*?)</details>`).exec(html);
        assert.ok(block, `${course.key}/${m.key} has its block`);
        assert.ok(block[1].includes(`Version ${changes[m.key].length} · checked <time datetime="${date}">${longDate(date)}</time>`), `${m.key} version and date`);
        assert.ok(block[1].includes(`href="${moduleUrl(course, m)}#chapter-changes"`), `${m.key} links its changes`);
        const items = chapterSources(withoutChecked(source));
        for (const href of sourceLinks(items)) assert.ok(block[1].includes(`href="${href}"`), `${m.key}: ${href}`);
        assert.equal((block[1].match(/<li>/g) || []).length, items.length, `${m.key}: every source item`);
        if (!items.length) assert.ok(block[1].includes('does not list its sources on its page yet'), m.key);
        chapters += 1;
        links += sourceLinks(items).length;
      }
    }
    assert.equal(chapters, 25, 'marketing-basics (9), marketing-pro (15) and design (1)');
    assert.ok(links > 80, `${links} source links`);
  });

  test('every marketing-pro chapter has a source list to show', () => {
    const pro = liveReg.courses.find((c) => c.key === 'marketing-pro');
    for (const m of pro.modules) assert.ok(chapterSources(read(`learn/content/marketing-pro/${m.key}.html`)).length > 0, m.key);
  });

  test('the change log lists every change, newest first, and links the open numbers', () => {
    const html = live.get('web/academy/about/index.html');
    const log = /<ol class="about__log" reversed>([\s\S]*?)<\/ol>/.exec(html)[1];
    const total = ['marketing-basics', 'marketing-pro', 'design']
      .map((k) => Object.values(JSON.parse(read(`learn/content/${k}/changes.json`))).flat().length)
      .reduce((a, b) => a + b, 0);
    assert.equal((log.match(/<li>/g) || []).length, total);
    const dates = [...log.matchAll(/<time datetime="([^"]+)">/g)].map((m) => m[1]);
    assert.deepEqual(dates, [...dates].sort().reverse());
    assert.ok(html.includes('href="/academy/numbers/"'));
  });

  test('says how a chapter is made, links a way to suggest a fix and the terms', () => {
    const html = asBuilt.get('web/academy/about/index.html');
    for (const want of ['Built with Claude', 'leading and experimental', 'bleeding edge and sovereign', 'Fact-checked against sources',
      'Read by a person', 'id="fix"', 'mailto:hand@handprotocol.org', 'href="/academy/terms/"', 'Contributors', 'Reciprocates']) {
      assert.ok(html.includes(want), want);
    }
  });

  test('draft courses stay off it, as on the open numbers page', () => {
    const html = asBuilt.get('web/academy/about/index.html');
    assert.ok(!html.includes('sources-of-marketing'));
    assert.ok(html.includes('sources-of-design-picture-to-page'), 'a live versioned course is on it');
    const none = loadRegistry(REPO);
    none.courses.find((c) => c.key === 'design').status = 'draft';
    assert.ok(buildOutputs(REPO, none, { today: TODAY }).get('web/academy/about/index.html')
      .includes('No course on this list keeps chapter sources and versions yet.'));
  });

  test('the page does not change with the day it is built', () => {
    const a = buildOutputs(REPO, marketingLive(), { today: '2026-12-14' }).get('web/academy/about/index.html');
    const b = buildOutputs(REPO, marketingLive(), { today: '2027-01-20' }).get('web/academy/about/index.html');
    assert.equal(a, b);
  });
});

describe('no AI model is named', () => {
  test('the deny list catches names, versions and any case', () => {
    assert.deepEqual(modelNamesIn('<p>We tried GPT-4o and gemini 2.5, then Llama.</p>'), ['GPT-4o', 'gemini 2.5', 'Llama']);
    assert.deepEqual(modelNamesIn('<img alt="Claude logo">'), ['Claude']);
    assert.deepEqual(modelNamesIn('<!-- Claude --><p>leading and experimental models</p>'), []);
    assert.deepEqual(modelNamesIn('<a href="/academy/claude-code-101/">Course home</a>'), [], 'a link target is not a word on the page');
    assert.ok(MODEL_NAMES.includes('Claude') && MODEL_NAMES.includes('GPT') && MODEL_NAMES.includes('Gemini') && MODEL_NAMES.includes('Llama'));
  });

  test('terms names none; about names only Claude (koH: built with Claude)', () => {
    assert.deepEqual(ABOUT_PAGE_NAMES, ['Claude']);
    for (const out of [asBuilt, live]) {
      assert.deepEqual(modelNamesIn(out.get('web/academy/terms/index.html')), [], 'terms');
      assert.deepEqual(modelNamesIn(out.get('web/academy/about/index.html')), ['Claude'], 'about');
    }
  });

  test('no built Learn page names one, outside the courses about a named coding tool', () => {
    for (const [out, reg] of [[asBuilt, loadRegistry(REPO)], [live, liveReg]]) {
      const tool = reg.courses.filter((c) => TOOL_COURSES.includes(c.key));
      const toolTitles = tool.flatMap((c) => [c.title, c.short]).filter(Boolean);
      const toolPage = (rel) => tool.some((c) => rel.startsWith(`web/academy/${c.slug}/`)) ||
        // The legacy course's flat pages and its home at /academy/.
        (/^web\/academy\/\d\d-[a-z-]+\/index\.html$/.test(rel)) ||
        (rel === 'web/academy/index.html' && !out.get(rel).includes('class="picker'));
      for (const [rel, html] of pagesOf(out)) {
        if (toolPage(rel)) continue;
        let s = html;
        for (const t of toolTitles) s = s.split(t).join(' ');
        const allowed = rel === 'web/academy/about/index.html' ? ABOUT_PAGE_NAMES : [];
        assert.deepEqual(modelNamesIn(s).filter((n) => !allowed.includes(n)), [], rel);
      }
    }
  });
});

describe('the share-time box', () => {
  test('is in the sign-up forms and on the learner\'s own pages, and never ticked as built', () => {
    let boxes = 0;
    for (const out of [asBuilt, live]) {
      for (const [rel, html] of pagesOf(out)) {
        for (const m of html.matchAll(/<input\b[^>]*name="share_time"[^>]*>/g)) {
          boxes += 1;
          assert.ok(!/\schecked\b/.test(m[0]), `${rel}: ${m[0]}`);
          assert.match(m[0], /type="checkbox"/);
        }
      }
    }
    assert.ok(boxes > 0);
    const home = asBuilt.get('web/academy/marketing-basics/index.html');
    assert.ok(home.includes('id="su-share"'), 'sign-up form');
    assert.ok(home.includes('id="signed-share"') && home.includes('data-share-toggle'), 'signed-in card');
    assert.ok(asBuilt.get('web/academy/join/index.html').includes('id="join-share"'), 'invite sign-up');
    assert.ok(asBuilt.get('web/academy/review/index.html').includes('id="review-share"'), 'review list');
    assert.ok(home.includes(SHARE_TIME_TEXT));
  });
});
