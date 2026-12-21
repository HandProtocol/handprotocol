// Reads redirect rules out of web/_redirects and netlify.toml text, so tests
// can compare the two files (redirects.test.mjs, switch.test.mjs).

export const isLearn = (r) => /^\/(?:academy|learn)(\/|$)/.test(r.from) || /^\/(?:academy|learn)(\/|$)/.test(r.to);
export const ruleKey = (r) => `${r.from} -> ${r.to} ${r.status}${r.force ? '!' : ''}`;

export function parseRedirectsFile(text) {
  return text.split('\n').map((line, i) => ({ line: i + 1, text: line.replace(/#.*/, '').trim() }))
    .filter((l) => l.text)
    .map(({ line, text: t }) => {
      const [from, to, code] = t.split(/\s+/);
      const m = /^(\d{3})(!?)$/.exec(code || '301');
      return { line, from, to, status: Number(m ? m[1] : 301), force: !!(m && m[2]) };
    });
}

export function parseToml(src) {
  return src.split(/^\[\[redirects\]\]\s*$/m).slice(1).map((block) => {
    const body = block.split(/^\[/m)[0];
    const field = (name) => {
      const m = new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm').exec(body);
      return m ? m[1].replace(/^"(.*)"$/, '$1') : null;
    };
    return { from: field('from'), to: field('to'), status: Number(field('status') || 301), force: field('force') === 'true' };
  });
}
