// The help switch in built pages (phase M2b, koH 2026-12-06). HAND offers
// human help only in the windows its funds allow, so every promise of human
// help comes in two versions side by side:
//
//   <p data-help="open" hidden>A person at HAND will get back to you.</p>
//   <p data-help="paused">Help is paused right now. ...</p>
//
// learn.js shows one by the state the server gives (core.helpState). As
// built, and whenever the state is unknown (offline, an error, no table
// yet), the paused one shows: it never over-promises.
//
// Rules for the markup: the open element carries `hidden`, and holds no
// element of its own tag (so stripHelpOpen can find its end).

// Words that promise a person will answer. A test fails when any of them is
// in a built page outside a data-help="open" element (learn/tests/help-switch.test.mjs).
export const HELP_PROMISES = [
  /\breach(?:es)? out\b/i,
  /\breal (?:person|human)\b[^.]{0,40}\b(?:at|from) HAND\b/i,
  /\bhas your back\b/i,
  /\bgets? back to (?:you|them)\b/i,
  /\bone (?:button|tap) away\b/i,
  /\bhuman-backed\b|\bwith a human behind\b/i,
  /\b(?:gets this|answers?|replies|reach(?:es)? out|helps?)\b[^.]{0,30}\bimmediately\b/i,
  /\busually (?:the same day|answers)\b|\bwithin one working day\b/i,
  /\ba human will\b/i,
  /\bsomeone at HAND\b/i,
  /\bpings? a real person\b|\bhas been pinged\b/i,
  /\bwalking through this with you\b|\bwalks the course with you\b/i,
];

const OPEN_RE = /<([a-z][a-z0-9]*)\b[^>]*\sdata-help="open"[^>]*>[\s\S]*?<\/\1>/gi;

// The page without its open versions: what a reader sees when the state is
// unknown.
export function stripHelpOpen(html) {
  return String(html).replace(OPEN_RE, ' ');
}

// Readable text of a page (attributes people read included), without code,
// comments or the open versions.
export function pausedProse(html) {
  const s = stripHelpOpen(String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|pre|code)\b[\s\S]*?<\/\1>/gi, ' '));
  const attrs = [...s.matchAll(/\s(?:content|title|placeholder|aria-label|alt)="([^"]*)"/g)].map((m) => m[1]);
  return [s.replace(/<[^>]*>/g, ' '), ...attrs].join(' ').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ');
}

// Every promise of human help left in a page once the open versions are out.
export function promisesOutsideSwitch(html) {
  const text = pausedProse(html);
  const found = [];
  for (const re of HELP_PROMISES) {
    const m = re.exec(text);
    if (m) found.push(m[0]);
  }
  return found;
}

// Two inline versions, already escaped HTML.
export function helpSpans(openHtml, pausedHtml) {
  return `<span data-help="open" hidden>${openHtml}</span><span data-help="paused">${pausedHtml}</span>`;
}
