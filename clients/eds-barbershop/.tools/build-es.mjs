// Writes es/index.html from index.html. index.html is the only page to edit:
// each translated node carries its Spanish in data-es (text), data-es-split (video
// captions), data-es-alt, data-es-aria-label or data-es-data-label (photo captions). Run after every edit; --check fails if stale.
//   node .tools/build-es.mjs [--check]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'es/index.html');
let html = readFileSync(join(root, 'index.html'), 'utf8');

const unescape = (v) => v.replace(/&quot;/g, '"');
const once = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`expected exactly one: ${from}`);
  html = html.replace(from, () => to);
};
const cut = (open, close, to) => {
  const i = html.indexOf(open), j = html.indexOf(close, i);
  if (i < 0 || j < 0) throw new Error(`marker missing: ${open}`);
  html = html.slice(0, i) + to + html.slice(j + close.length);
};

// text: replace everything between the tag and its matching close tag
const opener = /<([a-z][a-z0-9]*)\b((?:"[^"]*"|[^">])*?)\sdata-es(?:-split)?="([^"]*)"((?:"[^"]*"|[^">])*)>/;
for (let m; (m = opener.exec(html)); ) {
  const [tagText, name, before, es, after] = m;
  const start = m.index + tagText.length;
  if (name === 'meta') {
    const tag = `<meta${before}${after}>`.replace(/content="[^"]*"/, () => `content="${es}"`);
    html = html.slice(0, m.index) + tag + html.slice(start);
    continue;
  }
  const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, 'g');
  tags.lastIndex = start;
  let depth = 1, end = -1;
  for (let t; depth && (t = tags.exec(html)); ) { depth += t[1] ? -1 : 1; end = t.index; }
  if (depth) throw new Error(`no closing </${name}> for "${es}"`);
  html = html.slice(0, m.index) + `<${name}${before}${after}>` + unescape(es) + html.slice(end);
}
// attributes
for (const a of ['alt', 'aria-label', 'data-label'])
  html = html.replace(new RegExp(`\\s${a}="[^"]*"((?:"[^"]*"|[^">])*?)\\sdata-es-${a}="([^"]*)"`, 'g'), (_, mid, es) => ` ${a}="${es}"${mid}`);

once('<html lang="en">', '<html lang="es">');
once('<link rel="canonical" href="https://eds-barbershop.com/">', '<link rel="canonical" href="https://eds-barbershop.com/es/">');
once('<meta property="og:url" content="https://eds-barbershop.com/">', '<meta property="og:url" content="https://eds-barbershop.com/es/">');
cut('  /* en-only:', '/* /en-only */\n', '');
const link = /<!-- lang-link -->[\s\S]*?<!-- \/lang-link -->/;
if (!link.test(html)) throw new Error('marker missing: lang-link');
html = html.replace(link, (a) => a.replace('href="/es/" hreflang="es" lang="es" data-lang="es" aria-label="Ver en español"', 'href="/" hreflang="en" lang="en" data-lang="en" aria-label="View in English"').replace('>Español<', '>English<'));
if (!html.includes('href="/" hreflang="en" lang="en"')) throw new Error('the language link did not turn to English');
if (/data-es/.test(html)) throw new Error('untranslated data-es left in the Spanish page');

if (process.argv.includes('--check')) {
  const same = existsSync(out) && readFileSync(out, 'utf8') === html;
  console.log(same ? 'es/index.html is up to date' : 'es/index.html is stale: run node .tools/build-es.mjs');
  process.exit(same ? 0 : 1);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log('wrote es/index.html');
