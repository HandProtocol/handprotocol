// learn/content/<course>/scorecard.json: the audit scorecard of the module
// with scorecard: true. Checked here, rendered into the module page in place
// of <div data-scorecard></div> as a plain form that reads and prints with
// JavaScript off, merged into registry.js for scoring (core.scoreScorecard).
//
//   { "urgency": [ { "key", "title" } ],          (optional; most urgent first)
//     "urgentCap": 79,          (optional; the highest total while an item of
//                                the first urgency level is answered No)
//     "areas": [ { "key", "title", "weight",
//                  "items": [ { "id", "text", "how", "fix", "module", "check",
//                               "urgency", "scored", "unsureCaps", "if" } ] } ] }
//
// Weights sum to 100. Each item is a yes / no question where yes is good.
// urgency names a level from the list (the fix list is ordered by it);
// scored: false marks a fact that only decides which items apply (it needs
// no fix); unsureCaps: false means a "not sure" on an urgent item is listed
// to find out but never holds the score at urgentCap (a check the owner may
// have no way to make, like the Apple Maps phone without an iPhone); if:
// { id, is: "y" | "n", otherwise: "skip" | "zero" } (or a list) ties an item
// to an earlier one (core.scorecardApplies).

import { esc } from './templates.mjs';

export const SCORECARD_SLOT = '<div data-scorecard></div>';
export const SCORECARD_AREA_KEY_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const SCORECARD_ITEM_ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
// Keeps the saved answers well under the checkpoint cap.
export const SCORECARD_MAX_ITEMS = 60;
export const SCORECARD_WEIGHT_TOTAL = 100;

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Returns a list of problems; empty means the scorecard is usable.
export function validateScorecard(def, course) {
  const errors = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['must be a JSON object'];
  if (!Array.isArray(def.areas) || !def.areas.length) return ['areas must be a non-empty list'];
  const levels = new Set();
  if (def.urgency !== undefined) {
    if (!Array.isArray(def.urgency) || !def.urgency.length) errors.push('urgency must be a non-empty list');
    else def.urgency.forEach((u, i) => {
      if (!u || !isText(u.key) || !SCORECARD_AREA_KEY_RE.test(u.key)) errors.push(`urgency #${i + 1}: key must start with a letter; lowercase letters, digits and hyphens`);
      else if (levels.has(u.key)) errors.push(`urgency ${u.key}: key is used twice`);
      else levels.add(u.key);
      if (!u || !isText(u.title)) errors.push(`urgency #${i + 1}: title is required`);
    });
  }
  if (def.urgentCap !== undefined && (!Number.isInteger(def.urgentCap) || def.urgentCap < 0 || def.urgentCap > 100)) {
    errors.push('urgentCap must be a whole number from 0 to 100');
  }
  const moduleKeys = new Set(course.modules.map((m) => m.key));
  const areaKeys = new Set();
  const ids = new Set();
  let weights = 0;
  let items = 0;
  def.areas.forEach((a, ai) => {
    const where = `area ${a && isText(a.key) ? a.key : '#' + (ai + 1)}`;
    if (!a || typeof a !== 'object') { errors.push(`${where}: must be an object`); return; }
    if (!isText(a.key) || !SCORECARD_AREA_KEY_RE.test(a.key)) errors.push(`${where}: key must start with a letter; lowercase letters, digits and hyphens`);
    else if (areaKeys.has(a.key)) errors.push(`${where}: key is used twice`);
    if (isText(a.key)) areaKeys.add(a.key);
    if (!isText(a.title)) errors.push(`${where}: title is required`);
    if (!Number.isInteger(a.weight) || a.weight <= 0) errors.push(`${where}: weight must be a positive whole number`);
    else weights += a.weight;
    if (!Array.isArray(a.items) || !a.items.length) { errors.push(`${where}: needs at least one item`); return; }
    a.items.forEach((it, ii) => {
      items++;
      const iw = `${where} item ${it && isText(it.id) ? it.id : '#' + (ii + 1)}`;
      if (!it || typeof it !== 'object') { errors.push(`${iw}: must be an object`); return; }
      if (!isText(it.id) || !SCORECARD_ITEM_ID_RE.test(it.id)) errors.push(`${iw}: id must be lowercase letters, digits and hyphens (41 at most)`);
      else if (ids.has(it.id)) errors.push(`${iw}: id is used twice`);
      for (const f of it.scored === false ? ['text', 'how'] : ['text', 'how', 'fix']) if (!isText(it[f])) errors.push(`${iw}: ${f} is required`);
      if (it.scored !== undefined && it.scored !== false) errors.push(`${iw}: scored may only be false`);
      if (it.unsureCaps !== undefined && it.unsureCaps !== false) errors.push(`${iw}: unsureCaps may only be false`);
      if (it.urgency !== undefined && !levels.has(it.urgency)) errors.push(`${iw}: urgency "${it.urgency}" is not in the urgency list`);
      if (it.if !== undefined) {
        const conds = Array.isArray(it.if) ? it.if : [it.if];
        if (!conds.length) errors.push(`${iw}: if must name an item`);
        conds.forEach((c) => {
          if (!c || typeof c !== 'object' || !isText(c.id) || !ids.has(c.id)) errors.push(`${iw}: if must name an item that comes before it`);
          else if (c.id === it.id) errors.push(`${iw}: if cannot name the item itself`);
          if (c && c.is !== undefined && c.is !== 'y' && c.is !== 'n') errors.push(`${iw}: if.is must be "y" or "n"`);
          if (c && c.otherwise !== undefined && c.otherwise !== 'skip' && c.otherwise !== 'zero') errors.push(`${iw}: if.otherwise must be "skip" or "zero"`);
        });
      }
      if (isText(it.id)) ids.add(it.id);
      if (!moduleKeys.has(it.module)) errors.push(`${iw}: module "${it.module}" is not a module of ${course.key}`);
      if (it.check !== undefined && it.check !== null && !isText(it.check)) errors.push(`${iw}: check must be text or null`);
    });
  });
  if (weights !== SCORECARD_WEIGHT_TOTAL && !errors.some((e) => /weight must/.test(e))) {
    errors.push(`area weights must add up to ${SCORECARD_WEIGHT_TOTAL} (they add up to ${weights})`);
  }
  if (items > SCORECARD_MAX_ITEMS) errors.push(`at most ${SCORECARD_MAX_ITEMS} items (found ${items})`);
  return errors;
}

// What the browser needs (registry.js): no extra keys from the file.
export function scorecardForBrowser(def) {
  return {
    ...(def.urgentCap !== undefined ? { urgentCap: def.urgentCap } : {}),
    ...(def.urgency ? { urgency: def.urgency.map((u) => ({ key: u.key, title: u.title })) } : {}),
    areas: def.areas.map((a) => ({
      key: a.key,
      title: a.title,
      weight: a.weight,
      items: a.items.map((it) => ({
        id: it.id, text: it.text, how: it.how, module: it.module,
        ...(it.fix !== undefined ? { fix: it.fix } : {}),
        ...(it.urgency ? { urgency: it.urgency } : {}),
        ...(it.scored === false ? { scored: false } : {}),
        ...(it.unsureCaps === false ? { unsureCaps: false } : {}),
        ...(it.if !== undefined ? { if: it.if } : {}),
      })),
    })),
  };
}

const CHOICES = [['y', 'Yes'], ['n', 'No'], ['u', 'Not sure']];

// The scorecard as static markup, indented to sit in a lesson section.
// saved: { a: { <id>: 'y' | 'n' | 'u' }, biz, date } marks those answers
// (the build passes none).
export function renderScorecard(def, saved = {}) {
  const answers = (saved && saved.a) || {};
  let n = 0;
  const areas = def.areas.map((a) => {
    const items = a.items.map((it) => {
      n++;
      const radios = CHOICES.map(([value, label]) =>
        `                <label><input type="radio" name="sc-${esc(it.id)}" value="${value}"${answers[it.id] === value ? ' checked' : ''}> ${label}</label>`).join('\n');
      return `            <div class="scorecard__item" data-scorecard-item="${esc(it.id)}">
              <p class="scorecard__q" id="sc-q-${esc(it.id)}">${n} · ${escText(it.text)}</p>
              <p class="scorecard__how" id="sc-how-${esc(it.id)}"><span class="scorecard__how-label">How to check:</span> ${escText(it.how)}</p>
              <div class="scorecard__choices" role="radiogroup" aria-labelledby="sc-q-${esc(it.id)}" aria-describedby="sc-how-${esc(it.id)}">
${radios}
              </div>
            </div>`;
    }).join('\n');
    return `          <fieldset class="scorecard__area" data-scorecard-area="${esc(a.key)}">
            <legend>${escText(a.title)} <span class="scorecard__weight">${a.weight} of ${SCORECARD_WEIGHT_TOTAL} points</span></legend>
${items}
          </fieldset>`;
  }).join('\n');
  const biz = saved && saved.biz ? ` value="${esc(saved.biz)}"` : '';
  const date = saved && saved.date ? ` value="${esc(saved.date)}"` : '';
  return `<div class="scorecard" id="scorecard" data-scorecard>
          <p class="scorecard__note">Your scorecard is saved with your progress, and the HAND coach who supports you can see it.</p>
          <p class="scorecard__note">Never guess a fact about the business. If you cannot tell, answer <strong>Not sure</strong>. It is not a fail: it goes on a short list of things to find out.</p>
          <p class="scorecard__note">No website, or no shop customers visit? Say so in those questions, and the ones that do not apply are skipped. Having no website does cost points, since a website is one of the places people look, but none of the website detail questions count.</p>
          <div class="scorecard__meta">
            <div class="field">
              <label for="scorecard-biz">Business name (optional)</label>
              <input id="scorecard-biz" type="text" maxlength="120" autocomplete="off" data-scorecard-biz${biz}>
            </div>
            <div class="field">
              <label for="scorecard-date">Date (optional)</label>
              <input id="scorecard-date" type="date" data-scorecard-date${date}>
            </div>
          </div>
${areas}
          <div class="scorecard__result" data-scorecard-result hidden>
            <h3>Your result</h3>
            <p class="scorecard__total" role="status" aria-live="polite" data-scorecard-total></p>
            <div class="scorecard__list" data-scorecard-fixes hidden>
              <h4 data-scorecard-first-head>Start with these three</h4>
              <ol data-scorecard-first></ol>
              <details data-scorecard-later hidden>
                <summary><strong data-scorecard-later-head>After that</strong></summary>
                <ol start="4" data-scorecard-later-list></ol>
              </details>
            </div>
            <div class="scorecard__list" data-scorecard-unsure hidden>
              <h4>Things to find out</h4>
              <ul></ul>
            </div>
            <h4>Score by area</h4>
            <ul class="scorecard__areas" data-scorecard-areas></ul>
            <div class="scorecard__actions">
              <button class="btn btn--ghost btn--small" type="button" data-scorecard-print>Print the scorecard</button>
              <span class="scorecard__saved" data-scorecard-saved></span>
            </div>
          </div>
        </div>`;
}

// Replaces the one <div data-scorecard></div> in a fragment.
export function fillScorecard(html, def) {
  return html.replace(SCORECARD_SLOT, () => renderScorecard(def));
}
