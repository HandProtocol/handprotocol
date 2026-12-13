// Scrubbing for the code that the painting writes into each wash.
// The site is public, so every rule here errs on the side of dropping a line.

// Folders whose code is never written: their pools stay unwritten.
// Project slugs share the set: the Develop engine, its demo sites and the private-work pool stay unwritten too.
export const UNWRITTEN = new Set(['rr', 'kc-collective', 'biz', 'funding', 'governance', 'docs', 'plans', 'develop', 'demo-sites', 'private-work', 'command']);
export const isUnwritten = folder => !folder || folder.startsWith('.') || UNWRITTEN.has(folder);

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+|\\x40|\\u0040|\\u\{40\}/i;
const SCHEME = /\b[a-z][a-z0-9+.-]*:\/\//i;
const WWW = /\bwww\./i;
const TLDS = 'com|org|net|io|dev|app|co|lol|llc|ai|xyz|me|us|uk|ca|de|info|biz|edu|gov|so|sh|tv|fm|link|site|online|store|tech|cloud|page|studio|art|church|health|life|live|world|space|land|farm|shop|club|email|vercel|netlify|supabase|github';
const DOMAIN = new RegExp(`\\b[a-z0-9-]+(\\.[a-z0-9-]+)*\\.(${TLDS})(?=$|[/'"\`\\s:,;)\\]>?#&])`, 'i');
const DIGITS = /\d{7,}/;
// Absolute paths into someone's home folder (real or play, as in a fake terminal).
const HOME_PATH = /(?<![\w.])\/(home|Users)\/|[A-Z]:\\Users|~\/[A-Za-z]/;
// Phone and card numbers written with spaces, dots, brackets or dashes, in the open or inside a
// string literal (whose body is checked with those taken out).
const PHONE = /(\+?\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const CARD = /\b\d{4}([\s-]?\d{4}){3}\b/;
const squashedLiteral = line => [...line.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].some(m => DIGITS.test(m[2].replace(/[\s().+-]/g, '')));
const ADDRESS = /\b\d{1,5}\s+([NSEW]\.?\s+)?\w+(\s\w+)?\s+(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|hwy|ct|pkwy)\b/i;
const ZIP = /['"`]\d{5}(-\d{4})?['"`]/;
const IP = /\b\d{1,3}(\.\d{1,3}){2}\.(\d|\$\{|$)/;
const KEY_PREFIX = /\b(sk|pk|rk)_(test|live)|\bwhsec_|\bghp_|\bxox[abp]-|\bAKIA[0-9A-Z]{12,}|\beyJ[A-Za-z0-9_-]{8,}|\$2[aby]\$|\bssh-(rsa|ed25519|dss)\b|\bsb_(secret|publishable)_|\bre_[A-Za-z0-9]/;
// Latitude and longitude pin a place: coordinate words beside a decimal, or a high-precision decimal.
const COORD = /\b(lat|lng|lon|latitude|longitude|coords?|coordinates|bbox|bounds)\b[^\n]*-?\d+\.\d+|-?\b\d{1,3}\.\d{4,}/i;
// Slug-like literals (three or more kebab parts) often name a business or a place.
const SLUG = /^[a-z0-9]+(-[a-z0-9]+){2,}$/;
// Words kept out of anything HAND publishes.
// Place names that tie code to a city: the painting stays placeless.
const PLACE_WORDS = new Set(['austin', 'atx', 'texas', 'houston', 'dallas', 'travis']);
// AI model and provider names stay out of public copy, painted code included.
const AI_WORDS = new Set(['claude', 'anthropic', 'openai', 'gpt', 'chatgpt', 'gemini', 'llama', 'mistral', 'xai', 'grok', 'sonnet', 'opus', 'haiku', 'deepseek', 'qwen', 'copilot', 'llm',
  'groq', 'perplexity', 'cohere', 'ollama', 'together', 'replicate', 'o1', 'o3', 'o4']);
const AI_MODEL = /\bo\d(-mini)?\b/i;
// Third-party businesses that code sometimes names.
const BRAND_WORDS = new Set(['partiful', 'eventbrite', 'brale']);
// Internal project and place names, and swear words, kept as FNV-1a hashes so that this public
// file never spells them out. Add one with: node -e "import('./scripts/scrub.mjs').then(m => console.log(m.hash('word')))"
const HIDDEN = new Set([4017790496, 132558501, 2785357965, 94266051, 3089938765, 4049685110, 2623304629, 697257002, 3853062422,
  1218255316, 2167920858, 3866578250, 2302528950, 2824268595, 28231040, 3685727517, 2185256537, 846393306, 2444789715]);
// Environment reads and key-shaped names: the value is not here, but the line still reads like one.
const ENV = /process\.env|import\.meta\.env|Deno\.env|service_?role|service_?key|anon_?key|_KEY\b|\bsecretKey|\bapiKey/i;
const OFF_WORDS = new Set(['earn', 'earns', 'earned', 'earning', 'earnings', 'reward', 'rewards', 'rewarded', 'bonus', 'bonuses', 'ssn']);
const HEX = /[0-9a-f]{16,}/i;
const TOKENISH = /[A-Za-z0-9_-]{24,}/;
const WORDS = /password|passwd|secret|token|apikey|api_key|bearer|credential|cookie|private_key|phone|email|\bpass\b|\bpw\b|\bpin\b/i;
const CAP_PAIR = /\b[A-Z][a-z]+\s+[A-Z][a-z]+/;
const CAP_WORD = /\b[A-Z][a-z]{2,}/;
const NON_ASCII_LETTER = /[^\x00-\x7f]/;
const CODEISH = /=|\(|\{|\bfunction\b|\bconst\b|\blet\b|\breturn\b/;

// Split identifiers into lower-case words (camelCase, snake_case, kebab-case).
const words = s => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// Extra words to keep out, computed at build time (proper nouns, people who commit, client and
// demo folder names), so no name ever has to be written into this public file.
let DENY = new Set(), PHRASES = [];
export function setDenyWords(list, phrases = []){
  denyMemo.clear();
  DENY = new Set([...list].map(w => String(w).toLowerCase()));
  PHRASES = [...phrases].map(p => ' ' + words(String(p)).join(' ') + ' ').filter(p => p.trim().includes(' '));
}
// Every word reading of a line: camelCase split, and whole letter runs (so ZeroBlur is both).
const readings = s => new Set([...words(s), ...(s.toLowerCase().match(/[a-z]+/g) || [])]);
const hasPhrase = s => { if (!PHRASES.length) return false; const flat = ' ' + words(s).join(' ') + ' '; return PHRASES.some(p => flat.includes(p)); };
export const splitWords = words;

function sensitiveOnce(line){
  return EMAIL.test(line) || SCHEME.test(line) || WWW.test(line) || DOMAIN.test(line) || DIGITS.test(line) || HOME_PATH.test(line) ||
    PHONE.test(line) || CARD.test(line) || squashedLiteral(line) || ADDRESS.test(line) || ZIP.test(line) || AI_MODEL.test(line) ||
    IP.test(line) || HEX.test(line) || TOKENISH.test(line) || WORDS.test(line) || KEY_PREFIX.test(line) ||
    COORD.test(line) || ENV.test(line) || hasPhrase(line) ||
    [...readings(line)].some(w => OFF_WORDS.has(w) || PLACE_WORDS.has(w) || AI_WORDS.has(w) || BRAND_WORDS.has(w) || DENY.has(w) || HIDDEN.has(hash(w)));
}

// Values split into pieces joined with + are checked joined up too: once with adjacent string
// literals run together, and once with every + and quote mark taken out (for addresses and keys).
export function isSensitive(line){
  if (sensitiveOnce(line)) return true;
  const joined = line.replace(/['"`]\s*\+\s*['"`]/g, '');
  if (joined !== line && sensitiveOnce(joined)) return true;
  if (!line.includes('+')) return false;
  const flat = line.replace(/\s*\+\s*/g, '').replace(/['"`]/g, '');
  return EMAIL.test(flat) || SCHEME.test(flat) || WWW.test(flat) || DOMAIN.test(flat) || KEY_PREFIX.test(flat);
}

export function isCommentLine(t){
  return /^(\/\/|\/\*|<!--|-->|"""|'''|#!|#\s|#$|--\s|--$|\*\/|\*(\s|$))/.test(t) || /\*\/$/.test(t) || /-->$/.test(t);
}

// A literal is blanked when it is long, or reads like prose, a name or a place.
function blankLiteral(body){
  if (body.length > 24) return true;
  if (CAP_PAIR.test(body)) return true;
  if (NON_ASCII_LETTER.test(body)) return true;
  if (SLUG.test(body)) return true;
  if (/^@\w{3,}$/.test(body)) return true;              // a social or chat handle
  // Six or more characters, letters and digits mixed, no space: a password, an id or a key.
  if (/^\S{6,}$/.test(body) && /[A-Za-z]/.test(body) && /\d/.test(body) && !/^#[0-9a-f]{3,8}$/i.test(body) &&
    !/^-?\d*\.?\d+(px|rem|em|ms|s|%|vh|vw|deg|fr|ch)$/.test(body)) return true;
  // Words only (letters, apostrophes, hyphens, spaces) with a capital: a name, a title, a phrase.
  if (CAP_WORD.test(body) && /^[A-Za-z' -]+$/.test(body)) return true;
  if (CAP_WORD.test(body) && (/\s/.test(body) || /^[A-Z][a-z]+$/.test(body))) return true;
  return false;
}

const LITERAL = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const TEXT_NODE = />([^<>]*[A-Za-z][^<>]*)</g;

export function scrubLine(line, folder){
  if (isUnwritten(folder) || typeof line !== 'string') return null;
  return scrubParts(line)?.out ?? null;
}

// The scrub of one line, with the text the sensitivity checks saw (`raw`): the line after its
// trailing comment is cut, before string literals are blanked. -> { raw, out } or null.
function scrubParts(line){
  let t = line.trim();
  if (!t || isCommentLine(t)) return null;
  // Trailing comments: `code // note`, `code /* note */`, `code  # note`.
  t = t.replace(/\/\*.*?\*\//g, '').replace(/\s+\/\/.*$/, '').replace(/\s+#\s.*$/, '').replace(/\s+--\s.*$/, '').trim();
  if (!t || isSensitive(t)) return null;
  const raw = t;
  let blanked = 0;
  t = t.replace(LITERAL, (m, q, body) => blankLiteral(body) ? (blanked++, q + '…' + q) : m);
  t = t.replace(TEXT_NODE, (m, body) => body.trim() && blankLiteral(body.trim()) ? (blanked++, '>…<') : m);
  if (blanked){
    const rest = t.replace(/(['"`])…\1/g, '').replace(/>…</g, '').replace(/[\s,;()[\]{}+:.<>\/=]/g, '');
    if (blanked >= 3 || rest.length < 8) return null;
  }
  // Prose outside quotes (JSX or HTML text, SQL comments that slipped through).
  const bare = t.replace(LITERAL, '');
  if (CAP_PAIR.test(bare) || NON_ASCII_LETTER.test(bare.replace(/…/g, ''))) return null;
  // Prose: six or more bare words in a row.
  let run = 0;
  for (const w of bare.split(/\s+/)){ run = /^[A-Za-z']+$/.test(w) ? run + 1 : 0; if (run >= 6) return null; }
  if (t.length < 12 || t.length > 70 || !CODEISH.test(t)) return null;
  return { raw, out: t };
}

// Remove block comments (/* */, <!-- -->, Python triple-quoted docstrings) keeping line breaks.
export function stripBlockComments(text, ext = ''){
  const keepLines = m => m.replace(/[^\n]/g, '');
  let out = text.replace(/\/\*[\s\S]*?\*\//g, keepLines).replace(/<!--[\s\S]*?-->/g, keepLines);
  if (ext === 'py') out = out.replace(/("""|''')[\s\S]*?\1/g, keepLines);
  // An unclosed opener runs to the end of the file.
  out = out.replace(/\/\*[\s\S]*$/, keepLines).replace(/<!--[\s\S]*$/, keepLines);
  return out;
}

export function scrubText(text, folder, ext){
  if (isUnwritten(folder)) return [];
  const out = [];
  for (const raw of stripBlockComments(text, ext).split('\n')){ const s = scrubLine(raw, folder); if (s) out.push(s); }
  return out;
}

// Candidate lines for the blob cache: the scrub with no deny list, so the result depends only on
// the blob's text and can be cached by its git SHA. Each candidate is the written line, or
// [line, raw] when literals were blanked; denyOk() applies the build's deny list to it later,
// which gives exactly what scrubLine() with that deny list would have kept.
export function scrubCandidates(text, ext){
  const keep = [DENY, PHRASES]; DENY = new Set(); PHRASES = [];
  try {
    const out = [];
    for (const l of stripBlockComments(text, ext).split('\n')){ const p = scrubParts(l); if (p) out.push(p.raw === p.out ? p.out : [p.out, p.raw]); }
    return out;
  } finally { [DENY, PHRASES] = keep; }
}
const denyMemo = new Map();
// True when a cached candidate survives the current deny list.
export function denyOk(c){
  const raw = Array.isArray(c) ? c[1] : c;
  let v = denyMemo.get(raw);
  if (v === undefined){ v = !isSensitive(raw); denyMemo.set(raw, v); }
  return v;
}
export const candidateLine = c => Array.isArray(c) ? c[0] : c;

// Deterministic PRNG and string hash.
export function hash(str){
  let h = 2166136261;
  for (let i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry(s){
  return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

const KINDS = [
  ['function', /\bfunction\b|^(async\s+)?def\s|^(export\s+)?(async\s+)?function/],
  ['arrow', /=>/],
  ['selector', /^[.#:@\w\[*>~+,\s-]+\{\s*[^}]*\}?$/],
  ['sql', /^(create|select|insert|update|alter|grant|with)\s/i],
  ['binding', /^(export\s+)?(const|let|var)\s/],
  ['return', /^return\b/],
  ['call', /\w\(/],
];
const kindOf = s => (KINDS.find(([, re]) => re.test(s)) || ['other'])[0];

// A varied, characterful sample of n unique lines, deterministic for a seed.
export function pickCode(lines, n, seed){
  const rnd = mulberry(typeof seed === 'number' ? seed : hash(String(seed)));
  const seen = new Set(), buckets = new Map();
  for (const s of lines){
    if (seen.has(s)) continue; seen.add(s);
    const k = kindOf(s); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(s);
  }
  for (const list of buckets.values()){
    for (let i = list.length - 1; i > 0; i--){ const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  }
  const order = [...buckets.keys()].sort();
  const out = [];
  while (out.length < n && order.some(k => buckets.get(k).length)){
    for (const k of order){ const list = buckets.get(k); if (list.length && out.length < n) out.push(list.pop()); }
  }
  return out;
}
