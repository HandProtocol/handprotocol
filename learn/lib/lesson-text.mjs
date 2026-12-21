// A module fragment as plain text and light Markdown, for a learner's coding
// agent (netlify/functions/learn-mcp.js reads it from the generated
// netlify/functions/_learn-lessons.json). Pure: HTML string in, data out.
//
// The fragments are our own hand-shaped HTML, so a tiny tokenizer is enough.
// Every element and class the converter meets must be one it knows: anything
// else throws, so new markup fails the build instead of dropping words.
//
// A block for one door is wrapped in fence lines the endpoint filters on
// (core.lessonTextForDoor):
//   :::door rep
//   ...
//   :::

import { stripHelpOpen } from './help-switch.mjs';
import core from './core-esm.mjs';
import { decodeEntities } from './fragment.mjs';

export const SITE_ORIGIN = 'https://handprotocol.org';
export const DOOR_OPEN = ':::door ';
export const DOOR_CLOSE = ':::';
export const INTRO_ID = 'intro';
export const SCORECARD_NOTE =
  '[The audit scorecard sits here. Answer it with the learn_submit_audit tool, or on the module page.]';

const VOID = new Set(['input', 'br', 'img', 'hr', 'source', 'track']);

// ----------------------------------------------------------------- parse --

function attrOf(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m ? decodeEntities(m[1]) : null;
}
const hasAttr = (attrs, name) => new RegExp(`(?:^|\\s)${name}(?=[\\s=>/]|$)`).test(attrs);
const classesOf = (node) => (attrOf(node.attrs, 'class') || '').split(/\s+/).filter(Boolean);
const hasClass = (node, c) => classesOf(node).includes(c);

// HTML -> { tag: '#root', children: [...] }; text nodes are { text }.
export function parseHtml(html) {
  const root = { tag: '#root', attrs: '', children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-z][a-z0-9]*)\s*>|<([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)|(<)/gi;
  let m;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) {
      const tag = m[1].toLowerCase();
      if (top.tag !== tag) throw new Error(`</${tag}> closes <${top.tag}>`);
      stack.pop();
    } else if (m[2]) {
      const node = { tag: m[2].toLowerCase(), attrs: m[3].replace(/\/$/, ''), children: [] };
      top.children.push(node);
      if (!VOID.has(node.tag)) stack.push(node);
    } else if (m[4] !== undefined) {
      top.children.push({ text: m[4] });
    } else {
      throw new Error('a stray "<" in the text');
    }
  }
  if (stack.length !== 1) throw new Error(`<${stack[stack.length - 1].tag}> is never closed`);
  return root;
}

// ---------------------------------------------------------------- inline --

const INLINE = new Set(['strong', 'em', 'code', 'kbd', 'a', 'br', 'span']);
const NEWLINE = '\u0000';

function absoluteHref(href) {
  if (!href) return '';
  if (href.startsWith('/')) return `${SITE_ORIGIN}${href}`;
  return href;
}

function inlineRaw(node) {
  if (node.text !== undefined) return decodeEntities(node.text);
  const inner = () => node.children.map(inlineRaw).join('');
  switch (node.tag) {
    case 'strong': return `**${inner().trim()}**`;
    case 'em': return `_${inner().trim()}_`;
    case 'code':
    case 'kbd': return `\`${inner().replace(/\s+/g, ' ').trim()}\``;
    case 'a': {
      const text = inner().trim();
      const href = absoluteHref(attrOf(node.attrs, 'href'));
      return href && href !== text ? `[${text}](${href})` : text;
    }
    case 'br': return NEWLINE;
    case 'span': {
      const cls = classesOf(node).filter((c) => !['eyebrow', 'callout__label', 'prompt-card__label'].includes(c));
      if (cls.length) throw new Error(`<span class="${cls.join(' ')}"> is not something the lesson text knows`);
      return inner();
    }
    default:
      throw new Error(`<${node.tag}> inside a line of text is not something the lesson text knows`);
  }
}

export function inlineText(node) {
  const raw = node.children ? node.children.map(inlineRaw).join('') : inlineRaw(node);
  return raw.replace(/[ \t\r\n]+/g, ' ').replace(new RegExp(` ?${NEWLINE} ?`, 'g'), '\n').trim();
}

// ----------------------------------------------------------------- block --

const isBlank = (n) => n.text !== undefined && !n.text.trim();

function fence(content) {
  let ticks = '```';
  while (content.includes(ticks)) ticks += '`';
  return `${ticks}text\n${content}\n${ticks}`;
}

function quoteLines(text) {
  return text.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
}

function listBlock(node, ordered) {
  const items = node.children.filter((c) => !isBlank(c));
  return items.map((li, i) => {
    if (li.tag !== 'li') throw new Error(`<${li.tag || 'text'}> directly inside a <${node.tag}>`);
    const marker = ordered ? `${i + 1}. ` : '- ';
    const pad = ' '.repeat(marker.length);
    const body = blocksOf(li.children).join('\n');
    return marker + body.split('\n').map((l, j) => (j === 0 || !l ? l : pad + l)).join('\n');
  }).join('\n');
}

function tableBlock(node) {
  const rows = [];
  const walk = (n) => {
    for (const c of n.children) {
      if (isBlank(c)) continue;
      if (c.tag === 'tr') rows.push(c);
      else if (['thead', 'tbody'].includes(c.tag)) walk(c);
      else throw new Error(`<${c.tag || 'text'}> inside a <table>`);
    }
  };
  walk(node);
  const cell = (c) => inlineText(c).replace(/\n/g, ' ').replace(/\|/g, '\\|');
  const lines = [];
  rows.forEach((tr, i) => {
    const cells = tr.children.filter((c) => !isBlank(c));
    for (const c of cells) if (!['th', 'td'].includes(c.tag)) throw new Error(`<${c.tag || 'text'}> inside a <tr>`);
    lines.push(`| ${cells.map(cell).join(' | ')} |`);
    if (i === 0 && cells.every((c) => c.tag === 'th')) lines.push(`|${cells.map(() => ' --- |').join('')}`);
  });
  return lines.join('\n');
}

function childNamed(node, cls) {
  return node.children.find((c) => c.tag && hasClass(c, cls)) || null;
}

function promptCard(node) {
  const bar = childNamed(node, 'prompt-card__bar');
  const labelNode = bar && childNamed(bar, 'prompt-card__label');
  const pre = node.children.find((c) => c.tag === 'pre');
  if (!pre) throw new Error('a .prompt-card has no <pre>');
  for (const c of node.children) {
    if (!isBlank(c) && c !== bar && c !== pre) throw new Error(`<${c.tag || 'text'}> inside a .prompt-card`);
  }
  const label = labelNode ? inlineText(labelNode) : 'Copy this';
  return `${label}:\n${fence(preText(pre))}`;
}

function preText(pre) {
  return pre.children.map((c) => {
    if (c.text !== undefined) return decodeEntities(c.text);
    if (['code', 'strong', 'em', 'span'].includes(c.tag)) return preText(c);
    throw new Error(`<${c.tag}> inside a <pre>`);
  }).join('').replace(/^\n/, '').replace(/\s+$/, '');
}

// A labelled box (callout, try-it): the label in bold, the rest quoted.
function labelledBox(label, bodyNodes) {
  const body = blocksOf(bodyNodes).join('\n\n');
  return quoteLines(label ? `**${label}**\n${body}` : body);
}

const DIV_CLASSES = new Set(['callout', 'callout--teal', 'callout--rose', 'prompt-card', 'try-it', 'table-scroll']);

function divBlock(node) {
  if (hasAttr(node.attrs, 'data-scorecard')) return [SCORECARD_NOTE];
  const door = attrOf(node.attrs, 'data-door');
  const cls = classesOf(node);
  const unknown = cls.filter((c) => !DIV_CLASSES.has(c));
  if (unknown.length) throw new Error(`<div class="${unknown.join(' ')}"> is not something the lesson text knows`);
  let out;
  if (cls.includes('prompt-card')) out = [promptCard(node)];
  else if (cls.includes('callout')) {
    const labelNode = childNamed(node, 'callout__label');
    out = [labelledBox(labelNode ? inlineText(labelNode) : '', node.children.filter((c) => c !== labelNode))];
  } else if (cls.includes('try-it')) {
    const head = childNamed(node, 'try-it__head');
    const body = childNamed(node, 'try-it__body');
    if (!body) throw new Error('a .try-it has no .try-it__body');
    out = [labelledBox(head ? inlineText(head) : '', body.children)];
  } else {
    out = blocksOf(node.children);
  }
  if (door !== null) {
    if (out.some((b) => b.includes(DOOR_OPEN))) throw new Error('a door block inside a door block');
    return [`${DOOR_OPEN}${door}\n${out.join('\n\n')}\n${DOOR_CLOSE}`];
  }
  return out;
}

function blockOf(node) {
  if (node.text !== undefined) {
    const t = inlineText({ text: node.text });
    return t ? [t] : [];
  }
  switch (node.tag) {
    case 'p': {
      const cls = classesOf(node).filter((c) => !['eyebrow', 'eyebrow--accent'].includes(c));
      if (cls.length) throw new Error(`<p class="${cls.join(' ')}"> is not something the lesson text knows`);
      const t = inlineText(node);
      return t ? [t] : [];
    }
    case 'h2': return [`## ${inlineText(node)}`];
    case 'h3': return [`### ${inlineText(node)}`];
    case 'ul': return [listBlock(node, false)];
    case 'ol': return [listBlock(node, true)];
    case 'pre': return [fence(preText(node))];
    case 'table': return [tableBlock(node)];
    case 'blockquote': return [quoteLines(inlineText(node))];
    case 'div': return divBlock(node);
    default:
      if (INLINE.has(node.tag)) {
        const t = inlineText({ children: [node] });
        return t ? [t] : [];
      }
      throw new Error(`<${node.tag}> is not something the lesson text knows`);
  }
}

// Inline runs next to blocks (an <li> with text and a <ul>) join into one line.
function blocksOf(nodes) {
  const out = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const t = inlineText({ children: run });
    if (t) out.push(t);
    run = [];
  };
  for (const n of nodes) {
    if (n.text !== undefined || INLINE.has(n.tag)) { run.push(n); continue; }
    flush();
    out.push(...blockOf(n));
  }
  flush();
  return out;
}

// ------------------------------------------------------------ checkpoint --

function checkpointOf(node) {
  const quiz = [];
  const checklist = [];
  let title = null;
  const visit = (n) => {
    for (const c of n.children) {
      if (isBlank(c)) continue;
      if (!c.tag) throw new Error(`text "${c.text.trim().slice(0, 40)}" loose in the checkpoint`);
      if (hasClass(c, 'checkpoint__head')) {
        const h = c.children.find((x) => x.tag === 'h2' || x.tag === 'h3');
        title = h ? inlineText(h) : null;
      } else if (hasClass(c, 'checkpoint__body')) visit(c);
      else if (hasClass(c, 'quiz-q')) quiz.push(quizOf(c, quiz.length + 1));
      else if (hasClass(c, 'check-list')) {
        // <div class="check-list"><label>, or <ul class="check-list"><li><label>
        const labels = c.children.filter((l) => !isBlank(l))
          .map((l) => (l.tag === 'li' ? l.children.filter((x) => !isBlank(x)) : [l])).flat();
        for (const l of labels) {
          if (l.tag !== 'label') throw new Error(`<${l.tag || 'text'}> in a .check-list`);
          const item = { text: inlineText({ children: l.children.filter((x) => x.tag !== 'input') }), door: attrOf(l.attrs, 'data-door') };
          const verify = attrOf(l.attrs, 'data-verify');
          if (verify !== null) item.verify = verify;
          checklist.push(item);
        }
      } else if (hasClass(c, 'checkpoint__actions') || hasClass(c, 'lesson-done')) {
        // the button, the result line and the done note are page chrome
      } else {
        throw new Error(`<${c.tag} class="${classesOf(c).join(' ')}"> in the checkpoint is not something the lesson text knows`);
      }
    }
  };
  visit(node);
  return { title, quiz, checklist };
}

function quizOf(node, n) {
  const textNode = childNamed(node, 'quiz-q__text');
  const whyNode = childNamed(node, 'quiz-q__why');
  const options = [];
  let id = null;
  const typed = attrOf(node.attrs, 'data-type') === 'text';
  let prompt = null;
  for (const c of node.children) {
    if (isBlank(c) || c === textNode || c === whyNode) continue;
    if (c.tag !== 'label') throw new Error(`quiz question ${n}: <${c.tag || 'text'}> is not something the lesson text knows`);
    const input = c.children.find((x) => x.tag === 'input');
    if (typed && input && attrOf(input.attrs, 'type') === 'text') {
      id = attrOf(input.attrs, 'name');
      prompt = inlineText({ children: c.children.filter((x) => x !== input) });
      continue;
    }
    if (!input || attrOf(input.attrs, 'type') !== 'radio') throw new Error(`quiz question ${n}: an option without a radio button`);
    id = attrOf(input.attrs, 'name');
    const option = { value: attrOf(input.attrs, 'value'), label: inlineText({ children: c.children.filter((x) => x !== input) }) };
    const optWhy = attrOf(c.attrs, 'data-why');
    if (optWhy !== null) option.why = optWhy;
    options.push(option);
  }
  if (!textNode) throw new Error(`quiz question ${n} has no .quiz-q__text`);
  const out = {
    id,
    // "1 · " or "1. ": the endpoint numbers questions itself.
    text: inlineText(textNode).replace(/^\d+\s*[·.)]\s*/, ''),
    options,
    correct: attrOf(node.attrs, 'data-correct'),
    why: whyNode ? inlineText(whyNode) : null,
    door: attrOf(node.attrs, 'data-door'),
  };
  // Typed answers (graded by core.gradeAnswer with type and accept).
  if (typed) Object.assign(out, { type: 'text', accept: core.parseAccept(attrOf(node.attrs, 'data-accept') || ''), prompt });
  const section = attrOf(node.attrs, 'data-section');
  if (section !== null) out.section = section;
  return out;
}

// --------------------------------------------------------------- module --

// fragment HTML -> { sections: [{ id, title, door, text }], checkpoint: { title, quiz, checklist } }.
// Words before the first pinnable section become a section with id "intro"
// and the module's title. Throws on markup it does not know.
export function lessonText(html, moduleTitle) {
  // A coding agent reads one fixed text: the paused wording of every help
  // promise (help-switch.mjs), which never over-promises.
  const root = parseHtml(stripHelpOpen(html));
  const sections = [];
  let checkpoint = null;
  let loose = [];
  const flushLoose = () => {
    const blocks = blocksOf(loose);
    loose = [];
    if (!blocks.length) return;
    if (!sections.length) sections.push({ id: INTRO_ID, title: moduleTitle, door: null, text: blocks.join('\n\n') });
    else sections[sections.length - 1].text += `\n\n${blocks.join('\n\n')}`;
  };
  for (const node of root.children) {
    if (node.tag === 'section') {
      flushLoose();
      const id = attrOf(node.attrs, 'id');
      if (!hasAttr(node.attrs, 'data-pin') || !id) throw new Error('a <section> without data-pin and an id');
      if (id === INTRO_ID) throw new Error(`section id "${INTRO_ID}" is kept for the words before the first section`);
      const kids = node.children.filter((c) => !isBlank(c));
      const head = kids[0] && (kids[0].tag === 'h2' || kids[0].tag === 'h3') ? kids[0] : null;
      const blocks = blocksOf(head ? kids.slice(1) : kids);
      sections.push({ id, title: head ? inlineText(head) : id, door: attrOf(node.attrs, 'data-door'), text: blocks.join('\n\n') });
    } else if (node.tag === 'div' && hasAttr(node.attrs, 'data-checkpoint')) {
      flushLoose();
      if (checkpoint) throw new Error('two checkpoints');
      checkpoint = checkpointOf(node);
    } else {
      loose.push(node);
    }
  }
  flushLoose();
  if (!checkpoint) throw new Error('no checkpoint');
  return { sections, checkpoint };
}

// Everything learn-mcp serves, from the built registry and content:
//   courses   non-retired courses (drafts too) in registry order
//   fragments { '<course>/<module>': html }
//   achievements { <course>: { <module>: [...] } }  (achievementsForBrowser)
//   scorecards   { <course>: def }                  (scorecardForBrowser)
// Returns { courses: { <key>: { title, short, status, doors, final, scorecard?, modules: [...] } } }.
export function lessonsData(courses, fragments, achievements, scorecards) {
  const out = {};
  for (const course of courses) {
    const modules = course.modules.map((mod, i) => {
      const id = `${course.key}/${mod.key}`;
      let parsed;
      try {
        parsed = lessonText(fragments[id], mod.title);
      } catch (err) {
        throw new Error(`learn/content/${id}.html: lesson text: ${err.message}`);
      }
      const ach = (achievements[course.key] && achievements[course.key][mod.key]) || [];
      return {
        key: mod.key,
        num: core.moduleNumber(i),
        label: core.moduleLabel(i),
        title: mod.title,
        minutes: mod.minutes,
        ...(mod.scorecard ? { scorecard: true } : {}),
        sections: parsed.sections,
        checkpoint: parsed.checkpoint,
        achievements: ach.map((a) => ({ key: a.key, title: a.title, how: a.how, door: a.door || null })),
      };
    });
    out[course.key] = {
      title: course.title,
      short: course.short,
      status: course.status,
      doors: course.doors || null,
      final: course.final,
      ...(scorecards[course.key] ? { scorecard: scorecards[course.key] } : {}),
      modules,
    };
  }
  return { courses: out };
}
