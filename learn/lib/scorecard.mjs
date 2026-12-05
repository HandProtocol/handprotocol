// learn/content/<course>/scorecard.json: the audit scorecard of the module
// with scorecard: true. Checked here, rendered into the module page in place
// of <div data-scorecard></div> as a plain form that reads and prints with
// JavaScript off, merged into registry.js for scoring (core.scoreScorecard).
//
//   { "areas": [ { "key", "title", "weight",
//                  "items": [ { "id", "text", "how", "fix", "module", "check" } ] } ] }
//
// Weights sum to 100. Each item is a yes / no question where yes is good.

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
      if (isText(it.id)) ids.add(it.id);
      for (const f of ['text', 'how', 'fix']) if (!isText(it[f])) errors.push(`${iw}: ${f} is required`);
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
    areas: def.areas.map((a) => ({
      key: a.key,
      title: a.title,
      weight: a.weight,
      items: a.items.map((it) => ({ id: it.id, text: it.text, how: it.how, fix: it.fix, module: it.module })),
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
          <p class="scorecard__note">Never guess a fact about the business. If you cannot tell, answer <strong>Not sure</strong>.</p>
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
            <ul class="scorecard__areas" data-scorecard-areas></ul>
            <div class="scorecard__list" data-scorecard-fixes hidden>
              <h4>Fix these first</h4>
              <ol></ol>
            </div>
            <div class="scorecard__list" data-scorecard-unsure hidden>
              <h4>Things to find out</h4>
              <ul></ul>
            </div>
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
